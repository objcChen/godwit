package godwitmobile

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/godwit-email/godwit/core"
	"github.com/godwit-email/godwit/rpc"
	"github.com/godwit-email/godwit/rpcbind"
)

const (
	maxRPCBodyBytes       = 16 << 20 // 16 MiB
	maxScanBufferBytes    = 32 << 20 // 32 MiB
	initialScanBufferSize = 64 << 10 // 64 KiB
	maxPooledScanBufCap   = 256 << 10
	sseKeepAliveEvery     = 30 * time.Second
)

var scannerBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, 0, initialScanBufferSize)
		return &buf
	},
}

func acquireScannerBuf() *[]byte {
	bp := scannerBufPool.Get().(*[]byte)
	*bp = (*bp)[:0]
	return bp
}

func releaseScannerBuf(bp *[]byte) {
	if bp == nil || cap(*bp) > maxPooledScanBufCap {
		return
	}
	*bp = (*bp)[:0]
	scannerBufPool.Put(bp)
}

func pruneStaleUploads(cacheDir string, maxAge time.Duration) {
	uploadsDir := filepath.Join(cacheDir, "uploads")
	entries, err := os.ReadDir(uploadsDir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-maxAge)
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.RemoveAll(filepath.Join(uploadsDir, entry.Name()))
		}
	}
}

type httpServer struct {
	engine     *Engine
	svc        *core.Service
	dispatcher *rpc.Dispatcher
	codec      *rpc.Codec
	token      string
	cacheDir   string
	uiCtx      context.Context
	oauth      *oauthTracker
	avatarSem  chan struct{}
}

func newHTTPServer(e *Engine, svc *core.Service, uiCtx context.Context, token, cacheDir string, oauth *oauthTracker) (*httpServer, error) {
	d, err := rpc.NewDispatcher(svc, rpcbind.ExposeUI)
	if err != nil {
		return nil, fmt.Errorf("mobile engine: build RPC dispatcher: %w", err)
	}
	return &httpServer{
		engine:     e,
		svc:        svc,
		dispatcher: d,
		codec:      rpcbind.NewCodec(),
		token:      token,
		cacheDir:   cacheDir,
		uiCtx:      uiCtx,
		oauth:      oauth,
		avatarSem:  make(chan struct{}, 8),
	}, nil
}

func (h *httpServer) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", h.handleHealth)
	mux.HandleFunc("/rpc", h.handleRPC)
	mux.HandleFunc("/rpc/stream", h.handleRPCStream)
	mux.HandleFunc("/media/image", h.handleMediaImage)
	mux.HandleFunc("/media/avatar", h.handleMediaAvatar)
	mux.HandleFunc("/media/account-icon", h.handleMediaAccountIcon)
	mux.HandleFunc("/media/attachment", h.handleMediaAttachment)
	mux.HandleFunc("/media/upload", h.handleMediaUpload)
	mux.HandleFunc("/oauth/callback", h.handleOAuthCallback)
	return h.withCORS(mux)
}

func isAllowedOrigin(origin string) bool {
	if origin == "" {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	switch strings.ToLower(u.Scheme) {
	case "capacitor", "ionic":
		return host == "localhost"
	case "http", "https":
		return host == "localhost" || host == "127.0.0.1"
	default:
		return false
	}
}

func (h *httpServer) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if isAllowedOrigin(origin) {
			hdr := w.Header()
			hdr.Set("Access-Control-Allow-Origin", origin)
			hdr.Set("Vary", "Origin")
			hdr.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			hdr.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Filename, Cache-Control, Last-Event-ID")
			hdr.Set("Access-Control-Max-Age", "600")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h *httpServer) authorize(r *http.Request, allowQuery bool) bool {
	if h.token == "" {
		return false
	}
	var tok string
	if auth := r.Header.Get("Authorization"); auth != "" {
		if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
			tok = strings.TrimSpace(auth[7:])
		}
	}
	if tok == "" && allowQuery {
		tok = r.URL.Query().Get("token")
	}
	if len(tok) != len(h.token) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(tok), []byte(h.token)) == 1
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeUnauthorized(w http.ResponseWriter) {
	writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
}

func (h *httpServer) redact(text string) string {
	if h.token != "" {
		text = strings.ReplaceAll(text, h.token, "[redacted]")
	}
	if h.svc != nil {
		text = h.svc.Redact(text)
	}
	return text
}

func (h *httpServer) encodeUIError(err error) *rpc.WireError {
	we := h.codec.Encode(err, h.redact)
	if we.Code == rpc.CodeInternal || h.codec.IsSentinel(we) {
		we.Message = h.redact(err.Error())
	}
	return we
}

func (h *httpServer) connOptions() rpc.ConnOptions {
	return rpc.ConnOptions{
		MaxActive:   256,
		EncodeError: h.encodeUIError,
	}
}

func (h *httpServer) requestContext(r *http.Request) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithCancel(h.uiCtx)
	stop := context.AfterFunc(r.Context(), cancel)
	return ctx, func() {
		stop()
		cancel()
	}
}

func (h *httpServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"version": h.engine.Version(),
	})
}

type rpcRequestEnvelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

type rpcWireFrame struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpc.WireError  `json:"error,omitempty"`
}

func normalizeParams(raw json.RawMessage) (json.RawMessage, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return json.RawMessage("[]"), nil
	}
	if trimmed[0] != '[' {
		return nil, errors.New("params must be a JSON array")
	}
	var arr []json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &arr); err != nil {
		return nil, fmt.Errorf("invalid params array: %w", err)
	}
	return json.RawMessage(trimmed), nil
}

func (h *httpServer) handleRPC(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.authorize(r, false) {
		writeUnauthorized(w)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxRPCBodyBytes+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &rpc.WireError{Code: rpc.CodeParse, Message: "failed to read request body"},
		})
		return
	}
	if len(body) > maxRPCBodyBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &rpc.WireError{Code: rpc.CodeInvalidRequest, Message: "request body too large"},
		})
		return
	}

	var req rpcRequestEnvelope
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &rpc.WireError{Code: rpc.CodeParse, Message: "parse error"},
		})
		return
	}
	respID := req.ID
	if len(strings.TrimSpace(string(respID))) == 0 {
		respID = json.RawMessage("null")
	}
	if req.JSONRPC != "" && req.JSONRPC != "2.0" {
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      respID,
			Error:   &rpc.WireError{Code: rpc.CodeInvalidRequest, Message: "jsonrpc must be 2.0"},
		})
		return
	}
	if strings.TrimSpace(req.Method) == "" {
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      respID,
			Error:   &rpc.WireError{Code: rpc.CodeInvalidRequest, Message: "method is required"},
		})
		return
	}
	params, err := normalizeParams(req.Params)
	if err != nil {
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      respID,
			Error:   &rpc.WireError{Code: rpc.CodeInvalidParams, Message: err.Error()},
		})
		return
	}

	callCtx, cancel := h.requestContext(r)
	defer cancel()

	wireReq, err := json.Marshal(rpcWireFrame{
		JSONRPC: "2.0",
		ID:      json.RawMessage("1"),
		Method:  req.Method,
		Params:  params,
	})
	if err != nil {
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      respID,
			Error:   &rpc.WireError{Code: rpc.CodeInternal, Message: "marshal error"},
		})
		return
	}
	wireReq = append(wireReq, '\n')

	clientConn, serverConn := net.Pipe()
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_ = rpc.ServeConn(callCtx, serverConn, h.dispatcher, h.connOptions())
	}()

	writeErrCh := make(chan error, 1)
	go func() {
		defer wg.Done()
		_, werr := clientConn.Write(wireReq)
		writeErrCh <- werr
	}()

	bufPtr := acquireScannerBuf()
	sc := bufio.NewScanner(clientConn)
	sc.Buffer(*bufPtr, maxScanBufferBytes)
	var respLine []byte
	var scanErr error
	if sc.Scan() {
		respLine = append([]byte(nil), sc.Bytes()...)
	} else {
		scanErr = sc.Err()
	}
	releaseScannerBuf(bufPtr)

	_ = clientConn.Close()
	_ = serverConn.Close()
	cancel()
	wg.Wait()
	werr := <-writeErrCh

	if len(respLine) == 0 {
		msg := "rpc call closed without response"
		if scanErr != nil {
			msg = h.redact(scanErr.Error())
		} else if werr != nil {
			msg = h.redact(werr.Error())
		}
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      respID,
			Error:   &rpc.WireError{Code: rpc.CodeInternal, Message: msg},
		})
		return
	}

	var frame rpcWireFrame
	if err := json.Unmarshal(respLine, &frame); err != nil {
		writeJSON(w, http.StatusOK, rpcWireFrame{
			JSONRPC: "2.0",
			ID:      respID,
			Error:   &rpc.WireError{Code: rpc.CodeInternal, Message: "invalid rpc response"},
		})
		return
	}
	frame.ID = respID
	if req.Method == "BeginOAuth" && frame.Error == nil && len(frame.Result) > 0 {
		var pair []string
		if json.Unmarshal(frame.Result, &pair) == nil && len(pair) >= 2 {
			h.oauth.recordFromAuthURL(pair[1])
		}
	}
	writeJSON(w, http.StatusOK, frame)
}

func writeSSE(w http.ResponseWriter, flusher http.Flusher, event string, data []byte) error {
	if event != "" {
		if _, err := fmt.Fprintf(w, "event: %s\n", event); err != nil {
			return err
		}
	}
	if _, err := fmt.Fprintf(w, "data: %s\n\n", data); err != nil {
		return err
	}
	flusher.Flush()
	return nil
}

func (h *httpServer) handleRPCStream(w http.ResponseWriter, r *http.Request) {
	var method string
	var rawParams json.RawMessage

	switch r.Method {
	case http.MethodGet:
		if !h.authorize(r, true) {
			writeUnauthorized(w)
			return
		}
		q := r.URL.Query()
		method = strings.TrimSpace(q.Get("method"))
		if p := q.Get("params"); p != "" {
			rawParams = json.RawMessage(p)
		}
	case http.MethodPost:
		if !h.authorize(r, false) {
			writeUnauthorized(w)
			return
		}
		var req struct {
			Method string          `json:"method"`
			Params json.RawMessage `json:"params"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, maxRPCBodyBytes)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
			return
		}
		method = strings.TrimSpace(req.Method)
		rawParams = req.Params
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	if method == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "method is required"})
		return
	}
	params, err := normalizeParams(rawParams)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}

	wireReq, err := json.Marshal(rpcWireFrame{
		JSONRPC: "2.0",
		ID:      json.RawMessage("1"),
		Method:  method,
		Params:  params,
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "marshal error"})
		return
	}
	wireReq = append(wireReq, '\n')

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	openPayload, _ := json.Marshal(map[string]string{"method": method})
	if err := writeSSE(w, flusher, "open", openPayload); err != nil {
		return
	}

	callCtx, cancel := h.requestContext(r)
	defer cancel()

	clientConn, serverConn := net.Pipe()
	var wg sync.WaitGroup
	wg.Add(3)
	go func() {
		defer wg.Done()
		_ = rpc.ServeConn(callCtx, serverConn, h.dispatcher, h.connOptions())
	}()
	defer func() {
		cancel()
		_ = clientConn.Close()
		_ = serverConn.Close()
		wg.Wait()
	}()

	go func() {
		defer wg.Done()
		_, _ = clientConn.Write(wireReq)
	}()

	type lineItem struct {
		data []byte
		err  error
		eof  bool
	}
	lines := make(chan lineItem, 16)
	go func() {
		defer wg.Done()
		defer close(lines)
		bufPtr := acquireScannerBuf()
		defer releaseScannerBuf(bufPtr)
		sc := bufio.NewScanner(clientConn)
		sc.Buffer(*bufPtr, maxScanBufferBytes)
		for sc.Scan() {
			cp := append([]byte(nil), sc.Bytes()...)
			select {
			case lines <- lineItem{data: cp}:
			case <-callCtx.Done():
				return
			}
		}
		if err := sc.Err(); err != nil {
			select {
			case lines <- lineItem{err: err}:
			case <-callCtx.Done():
			}
		} else {
			select {
			case lines <- lineItem{eof: true}:
			case <-callCtx.Done():
			}
		}
	}()

	ticker := time.NewTicker(sseKeepAliveEvery)
	defer ticker.Stop()

	gotInitial := false
	for {
		select {
		case <-callCtx.Done():
			return
		case <-ticker.C:
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case item, ok := <-lines:
			if !ok || item.eof {
				_ = writeSSE(w, flusher, "end", []byte("{}"))
				return
			}
			if item.err != nil {
				if callCtx.Err() != nil {
					return
				}
				errJSON, _ := json.Marshal(&rpc.WireError{
					Code:    rpc.CodeInternal,
					Message: h.redact(item.err.Error()),
				})
				_ = writeSSE(w, flusher, "error", errJSON)
				return
			}

			var frame rpcWireFrame
			if err := json.Unmarshal(item.data, &frame); err != nil {
				continue
			}

			if !gotInitial && len(frame.ID) > 0 {
				gotInitial = true
				if frame.Error != nil {
					errJSON, _ := json.Marshal(frame.Error)
					_ = writeSSE(w, flusher, "error", errJSON)
					return
				}
				var streamAck struct {
					Stream uint64 `json:"stream"`
				}
				if json.Unmarshal(frame.Result, &streamAck) == nil && streamAck.Stream > 0 {
					continue
				}
				// Non-streaming method invoked on /rpc/stream: emit single result + end.
				res := frame.Result
				if len(res) == 0 {
					res = []byte("null")
				}
				_ = writeSSE(w, flusher, "message", res)
				_ = writeSSE(w, flusher, "end", []byte("{}"))
				return
			}

			switch frame.Method {
			case "$/stream":
				var args []json.RawMessage
				if json.Unmarshal(frame.Params, &args) == nil && len(args) >= 2 {
					if err := writeSSE(w, flusher, "message", args[1]); err != nil {
						return
					}
				}
			case "$/stream.end":
				var args []json.RawMessage
				if json.Unmarshal(frame.Params, &args) == nil && len(args) >= 2 && string(args[1]) != "null" {
					_ = writeSSE(w, flusher, "error", args[1])
				} else {
					_ = writeSSE(w, flusher, "end", []byte("{}"))
				}
				return
			}
		}
	}
}

func imageContentType(format string, sniff []byte) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "jpeg", "jpg":
		return "image/jpeg"
	case "png":
		return "image/png"
	case "gif":
		return "image/gif"
	case "webp":
		return "image/webp"
	case "svg", "svg+xml":
		return "image/svg+xml"
	case "avif":
		return "image/avif"
	case "bmp":
		return "image/bmp"
	case "ico", "x-icon":
		return "image/x-icon"
	}
	if len(sniff) > 0 {
		return http.DetectContentType(sniff)
	}
	return "application/octet-stream"
}

func (h *httpServer) handleMediaImage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.authorize(r, true) {
		writeUnauthorized(w)
		return
	}
	src := strings.TrimSpace(r.URL.Query().Get("url"))
	if src == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing url query parameter"})
		return
	}
	callCtx, cancel := h.requestContext(r)
	defer cancel()

	img, err := h.svc.CachedImage(callCtx, src)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": h.redact(err.Error())})
		return
	}
	f, err := os.Open(img.Path)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "cached image unavailable"})
		return
	}
	defer f.Close()

	var sniff [512]byte
	n, _ := f.Read(sniff[:])
	_, _ = f.Seek(0, io.SeekStart)

	w.Header().Set("Content-Type", imageContentType(img.Format, sniff[:n]))
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if info, err := f.Stat(); err == nil {
		w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, f)
	}
}

func (h *httpServer) handleMediaAvatar(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.authorize(r, true) {
		writeUnauthorized(w)
		return
	}
	msgStr := strings.TrimSpace(r.URL.Query().Get("msg"))
	addr := strings.TrimSpace(r.URL.Query().Get("addr"))
	if msgStr == "" && addr == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing msg or addr parameter"})
		return
	}

	reqCtx, stopReq := h.requestContext(r)
	defer stopReq()
	callCtx, cancel := context.WithTimeout(reqCtx, 20*time.Second)
	defer cancel()

	select {
	case h.avatarSem <- struct{}{}:
		defer func() { <-h.avatarSem }()
	case <-callCtx.Done():
		http.Error(w, "request cancelled", http.StatusRequestTimeout)
		return
	}

	var av core.Avatar
	var err error
	if msgStr != "" {
		msgID, perr := strconv.ParseInt(msgStr, 10, 64)
		if perr != nil || msgID <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid msg parameter"})
			return
		}
		av, err = h.svc.SenderAvatar(callCtx, msgID, true)
	} else {
		av, err = h.svc.ContactAvatarAllowRemote(callCtx, addr)
	}
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if len(av.Data) == 0 {
		w.Header().Set("Cache-Control", "private, max-age=1800")
		w.WriteHeader(http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", imageContentType(av.Format, av.Data))
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.Itoa(len(av.Data)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(av.Data)
	}
}

func (h *httpServer) handleMediaAccountIcon(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.authorize(r, true) {
		writeUnauthorized(w)
		return
	}
	idStr := strings.TrimSpace(r.URL.Query().Get("id"))
	accID, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil || accID <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid account id"})
		return
	}
	callCtx, cancel := h.requestContext(r)
	defer cancel()

	icon, err := h.svc.AccountIcon(callCtx, accID)
	if err != nil || len(icon.Data) == 0 {
		w.Header().Set("Cache-Control", "private, max-age=300")
		w.WriteHeader(http.StatusNotFound)
		return
	}
	ct := strings.TrimSpace(icon.ContentType)
	if ct == "" {
		ct = http.DetectContentType(icon.Data)
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.Itoa(len(icon.Data)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(icon.Data)
	}
}

func (h *httpServer) handleMediaAttachment(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.authorize(r, true) {
		writeUnauthorized(w)
		return
	}
	idStr := strings.TrimSpace(r.URL.Query().Get("id"))
	attID, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil || attID <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid attachment id"})
		return
	}
	callCtx, cancel := h.requestContext(r)
	defer cancel()

	localPath, info, err := h.svc.GetAttachment(callCtx, attID)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": h.redact(err.Error())})
		return
	}
	f, err := os.Open(localPath)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "attachment file unavailable"})
		return
	}
	defer f.Close()

	ct := strings.TrimSpace(info.ContentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	disp := "inline"
	if dl := r.URL.Query().Get("download"); dl == "1" || strings.EqualFold(dl, "true") {
		disp = "attachment"
	}
	name := info.Name()
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disp, map[string]string{"filename": name}))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if st, err := f.Stat(); err == nil {
		w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, f)
	}
}

func safeUploadFilename(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw != "" {
		raw = filepath.Base(strings.ReplaceAll(raw, "\\", "/"))
	}
	raw = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || r == '/' || r == '\\' || r == ':' {
			return '_'
		}
		return r
	}, raw)
	if raw == "" || raw == "." || raw == ".." {
		return "attachment.bin"
	}
	return raw
}

func (h *httpServer) handleMediaUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.authorize(r, false) {
		writeUnauthorized(w)
		return
	}

	var src io.Reader
	var filename string
	var contentType string

	ct := r.Header.Get("Content-Type")
	if strings.HasPrefix(strings.ToLower(ct), "multipart/form-data") {
		r.Body = http.MaxBytesReader(w, r.Body, core.MaxMessageBytes+(2<<20))
		if err := r.ParseMultipartForm(4 << 20); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart upload"})
			return
		}
		defer func() {
			if r.MultipartForm != nil {
				_ = r.MultipartForm.RemoveAll()
			}
		}()
		file, hdr, err := r.FormFile("file")
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing multipart field 'file'"})
			return
		}
		defer file.Close()
		src = file
		filename = r.FormValue("filename")
		if filename == "" && hdr != nil {
			filename = hdr.Filename
		}
		if hdr != nil {
			contentType = hdr.Header.Get("Content-Type")
		}
	} else {
		src = r.Body
		filename = r.Header.Get("X-Filename")
		contentType = ct
	}

	filename = safeUploadFilename(filename)
	var idBytes [12]byte
	_, _ = rand.Read(idBytes[:])
	dir := filepath.Join(h.cacheDir, "uploads", hex.EncodeToString(idBytes[:]))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create upload directory"})
		return
	}
	dstPath := filepath.Join(dir, filename)
	dst, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to stage upload file"})
		return
	}

	n, copyErr := io.Copy(dst, io.LimitReader(src, core.MaxMessageBytes+1))
	closeErr := dst.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.RemoveAll(dir)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed writing upload"})
		return
	}
	if n > core.MaxMessageBytes {
		_ = os.RemoveAll(dir)
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "attachment exceeds 25 MB limit"})
		return
	}
	if contentType == "" || contentType == "application/octet-stream" {
		if f, err := os.Open(dstPath); err == nil {
			var buf [512]byte
			rn, _ := f.Read(buf[:])
			_ = f.Close()
			if rn > 0 {
				contentType = http.DetectContentType(buf[:rn])
			}
		}
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"path":        dstPath,
		"filename":    filename,
		"size":        n,
		"contentType": contentType,
	})
}

func (h *httpServer) handleOAuthCallback(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	raw := (&url.URL{
		Scheme:   DefaultOAuthScheme,
		Host:     "oauth",
		RawQuery: r.URL.RawQuery,
	}).String()
	err := h.engine.HandleOAuthCallback(raw)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, "<!doctype html><meta charset=utf-8><title>Godwit</title><h1>Sign-in could not be completed</h1><p>Please return to Godwit and try again.</p>")
		return
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, "<!doctype html><meta charset=utf-8><title>Godwit</title><h1>Signed in</h1><p>You may return to Godwit now.</p>")
}
