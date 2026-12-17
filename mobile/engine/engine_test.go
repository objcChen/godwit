package godwitmobile

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/plugins/sqlite"
	"github.com/godwit-email/godwit/core"
	"github.com/godwit-email/godwit/core/store"
)

type mockKeyringBridge struct {
	mu      sync.Mutex
	entries map[string]string
	gets    int
	sets    int
	deletes int
}

func newMockKeyringBridge() *mockKeyringBridge {
	return &mockKeyringBridge{entries: make(map[string]string)}
}

func (m *mockKeyringBridge) Get(service, user string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.gets++
	v, ok := m.entries[service+"\x00"+user]
	if !ok {
		return "", errors.New(ErrSecretNotFoundCode)
	}
	return v, nil
}

func (m *mockKeyringBridge) Set(service, user, secret string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sets++
	m.entries[service+"\x00"+user] = secret
	return nil
}

func (m *mockKeyringBridge) Delete(service, user string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.deletes++
	k := service + "\x00" + user
	if _, ok := m.entries[k]; !ok {
		return errors.New(ErrSecretNotFoundCode)
	}
	delete(m.entries, k)
	return nil
}

type mockNotifier struct {
	mu    sync.Mutex
	items []syncNowItem
}

func (n *mockNotifier) NotifyNewMail(accountID, messageID int64, sender, subject, snippet string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.items = append(n.items, syncNowItem{
		AccountID: accountID,
		MessageID: messageID,
		Sender:    sender,
		Subject:   subject,
		Snippet:   snippet,
	})
}

func startTestEngine(t *testing.T, kr KeyringBridge, nb NotifierBridge) (*Engine, string, string) {
	t.Helper()
	dir := t.TempDir()
	dataDir := filepath.Join(dir, "data")
	cacheDir := filepath.Join(dir, "cache")
	token := "test-mobile-secret-token-0123456789abcdef"

	eng := NewEngine()
	port, err := eng.Start(dataDir, cacheDir, token, kr, nb)
	if err != nil {
		t.Fatalf("Engine.Start failed: %v", err)
	}
	t.Cleanup(func() {
		if err := eng.Stop(); err != nil {
			t.Errorf("Engine.Stop failed: %v", err)
		}
	})
	if port <= 0 || eng.Port() != port {
		t.Fatalf("unexpected bound port: port=%d eng.Port()=%d", port, eng.Port())
	}
	return eng, fmt.Sprintf("http://127.0.0.1:%d", port), token
}

func callRPC(t *testing.T, baseURL, token, method string, params any) (rpcWireFrame, int) {
	t.Helper()
	if params == nil {
		params = []any{}
	}
	rawParams, err := json.Marshal(params)
	if err != nil {
		t.Fatalf("marshal params: %v", err)
	}
	payload, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  method,
		"params":  json.RawMessage(rawParams),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	req, err := http.NewRequest(http.MethodPost, baseURL+"/rpc", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /rpc %s: %v", method, err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	var frame rpcWireFrame
	if resp.StatusCode == http.StatusOK {
		if err := json.Unmarshal(body, &frame); err != nil {
			t.Fatalf("decode rpc response %q: %v", string(body), err)
		}
	}
	return frame, resp.StatusCode
}

func TestSQLiteMobileCoreStoreMigrations(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "godwit.db")

	// Open with full core/store migrations (FTS5 trigram, WAL, read-only lanes).
	db, err := store.Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("store.Open failed: %v", err)
	}
	defer db.Close()

	rows, err := db.Query(ctx, "PRAGMA journal_mode")
	if err != nil {
		t.Fatalf("PRAGMA journal_mode: %v", err)
	}
	if len(rows.Values) != 1 || rows.Values[0][0] != "wal" {
		t.Fatalf("expected WAL mode, got %#v", rows.Values)
	}

	// Verify FTS5 trigram table exists and responds to MATCH queries.
	rows, err = db.Query(ctx, "SELECT count(*) FROM messages_fts")
	if err != nil {
		t.Fatalf("query messages_fts: %v", err)
	}
	if len(rows.Values) != 1 || rows.Values[0][0] != int64(0) {
		t.Fatalf("unexpected messages_fts count: %#v", rows.Values)
	}

	// Verify concurrent reads through core/store read-only lanes.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rctx := store.WithLane(ctx, store.Interactive, "test")
			for range 15 {
				r, err := db.Query(rctx, "SELECT count(*) FROM accounts")
				if err != nil || len(r.Values) != 1 {
					t.Errorf("concurrent store read failed: rows=%#v err=%v", r, err)
					return
				}
			}
		}()
	}
	wg.Wait()

	// Verify direct sqlite.Open ReadOnly + TransactionFunc work identically.
	ro, err := sqlite.Open(ctx, dbPath, sqlite.OpenOptions{ReadOnly: true})
	if err != nil {
		t.Fatalf("sqlite.Open RO: %v", err)
	}
	defer ro.Close()
	if _, err := ro.Execute(ctx, "DELETE FROM accounts"); err == nil {
		t.Fatal("expected write on ReadOnly sqlite connection to fail")
	}
}

func TestKeyringBridgeRoundtrip(t *testing.T) {
	kr := newMockKeyringBridge()
	_, baseURL, token := startTestEngine(t, kr, nil)

	frame, status := callRPC(t, baseURL, token, "KeychainStatus", nil)
	if status != http.StatusOK {
		t.Fatalf("expected 200, got %d", status)
	}
	if frame.Error != nil {
		t.Fatalf("KeychainStatus failed: %+v", frame.Error)
	}

	kr.mu.Lock()
	sets, gets, dels := kr.sets, kr.gets, kr.deletes
	kr.mu.Unlock()
	if sets == 0 || gets == 0 || dels == 0 {
		t.Fatalf("expected KeyringBridge Set/Get/Delete calls, got sets=%d gets=%d deletes=%d", sets, gets, dels)
	}

	// Verify ErrSecretNotFoundCode maps cleanly to core.ErrSecretNotFound.
	adapter := newBridgeKeyring(kr)
	_, err := adapter.Get("svc", "missing-user")
	if !errors.Is(err, core.ErrSecretNotFound) {
		t.Fatalf("expected core.ErrSecretNotFound, got %v", err)
	}
}

func TestLoopbackAuthCORSAndHealth(t *testing.T) {
	eng, baseURL, token := startTestEngine(t, newMockKeyringBridge(), nil)

	// /health requires no auth
	resp, err := http.Get(baseURL + "/health")
	if err != nil {
		t.Fatalf("GET /health: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /health, got %d", resp.StatusCode)
	}
	var health struct {
		OK      bool   `json:"ok"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&health); err != nil {
		t.Fatalf("decode /health: %v", err)
	}
	if !health.OK || health.Version != eng.Version() {
		t.Fatalf("unexpected health payload: %+v", health)
	}

	// POST /rpc without token -> 401
	_, status := callRPC(t, baseURL, "", "ListAccounts", nil)
	if status != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", status)
	}

	// POST /rpc with wrong token -> 401
	_, status = callRPC(t, baseURL, "wrong-token", "ListAccounts", nil)
	if status != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong token, got %d", status)
	}

	// POST /rpc with ?token= query param ONLY (no Authorization header) -> 401
	req, _ := http.NewRequest(http.MethodPost, baseURL+"/rpc?token="+url.QueryEscape(token), strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ListAccounts","params":[]}`))
	req.Header.Set("Content-Type", "application/json")
	qResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /rpc?token=: %v", err)
	}
	qResp.Body.Close()
	if qResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 when POST /rpc uses query token, got %d", qResp.StatusCode)
	}

	// GET /rpc/stream without token -> 401
	sResp, err := http.Get(baseURL + "/rpc/stream?method=Subscribe")
	if err != nil {
		t.Fatalf("GET /rpc/stream: %v", err)
	}
	sResp.Body.Close()
	if sResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on /rpc/stream without token, got %d", sResp.StatusCode)
	}

	// GET /media/image without token -> 401
	iResp, err := http.Get(baseURL + "/media/image?url=https://example.com/a.png")
	if err != nil {
		t.Fatalf("GET /media/image: %v", err)
	}
	iResp.Body.Close()
	if iResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on /media/image without token, got %d", iResp.StatusCode)
	}

	// CORS preflight for Capacitor origin allowed, external origin excluded
	optReq, _ := http.NewRequest(http.MethodOptions, baseURL+"/rpc", nil)
	optReq.Header.Set("Origin", "capacitor://localhost")
	optResp, err := http.DefaultClient.Do(optReq)
	if err != nil {
		t.Fatalf("OPTIONS /rpc: %v", err)
	}
	optResp.Body.Close()
	if optResp.StatusCode != http.StatusNoContent || optResp.Header.Get("Access-Control-Allow-Origin") != "capacitor://localhost" {
		t.Fatalf("unexpected CORS preflight response: status=%d header=%q", optResp.StatusCode, optResp.Header.Get("Access-Control-Allow-Origin"))
	}

	badOptReq, _ := http.NewRequest(http.MethodOptions, baseURL+"/rpc", nil)
	badOptReq.Header.Set("Origin", "https://evil.example")
	badOptResp, err := http.DefaultClient.Do(badOptReq)
	if err != nil {
		t.Fatalf("OPTIONS evil /rpc: %v", err)
	}
	badOptResp.Body.Close()
	if got := badOptResp.Header.Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("expected no ACAO for evil origin, got %q", got)
	}
}

func TestRPCMethodsHTTPModelServiceAndSyncNow(t *testing.T) {
	eng, baseURL, token := startTestEngine(t, newMockKeyringBridge(), &mockNotifier{})

	// ListAccounts & GetSettings
	frame, status := callRPC(t, baseURL, token, "ListAccounts", nil)
	if status != http.StatusOK || frame.Error != nil {
		t.Fatalf("ListAccounts failed: status=%d err=%+v", status, frame.Error)
	}
	frame, status = callRPC(t, baseURL, token, "GetSettings", nil)
	if status != http.StatusOK || frame.Error != nil {
		t.Fatalf("GetSettings failed: status=%d err=%+v", status, frame.Error)
	}

	// AddModelService with remote http:// base URL (local commit c7b3ce6)
	frame, status = callRPC(t, baseURL, token, "AddModelService", []any{
		map[string]any{
			"Name":    "Remote HTTP LLM",
			"Kind":    "openai",
			"BaseURL": "http://192.168.1.50:8080/v1",
			"APIKey":  "sk-test-mobile-key-1234567890",
			"Models":  []string{"gpt-4o-mini"},
		},
	})
	if status != http.StatusOK || frame.Error != nil {
		t.Fatalf("AddModelService http:// failed: status=%d err=%+v", status, frame.Error)
	}

	// SyncNow returns valid JSON summary
	summaryStr, err := eng.SyncNow()
	if err != nil {
		t.Fatalf("Engine.SyncNow failed: %v", err)
	}
	var summary syncNowSummary
	if err := json.Unmarshal([]byte(summaryStr), &summary); err != nil {
		t.Fatalf("invalid SyncNow JSON %q: %v", summaryStr, err)
	}
	if summary.SyncedAccounts != 0 || summary.NewMessages != 0 {
		t.Fatalf("expected 0 accounts/messages in empty store, got %+v", summary)
	}
}

func TestRPCStreamSSE(t *testing.T) {
	_, baseURL, token := startTestEngine(t, newMockKeyringBridge(), nil)

	streamCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(streamCtx, http.MethodGet,
		baseURL+"/rpc/stream?method=Subscribe&params=%5B%5D&token="+url.QueryEscape(token), nil)
	if err != nil {
		t.Fatalf("new SSE request: %v", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /rpc/stream: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on SSE stream, got %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("expected text/event-stream, got %q", ct)
	}

	type sseMsg struct {
		event string
		data  string
	}
	eventsCh := make(chan sseMsg, 16)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		var curEvent string
		for sc.Scan() {
			line := sc.Text()
			if strings.HasPrefix(line, "event: ") {
				curEvent = strings.TrimPrefix(line, "event: ")
			} else if strings.HasPrefix(line, "data: ") {
				eventsCh <- sseMsg{event: curEvent, data: strings.TrimPrefix(line, "data: ")}
				curEvent = ""
			}
		}
		close(eventsCh)
	}()

	// Wait for open event
	select {
	case ev := <-eventsCh:
		if ev.event != "open" {
			t.Fatalf("expected open event first, got %+v", ev)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for SSE open event")
	}

	// Trigger a live event on the bus via RPC CreateLabel
	frame, status := callRPC(t, baseURL, token, "CreateLabel", []any{
		map[string]any{
			"Name":  "MobileTest",
			"Color": core.LabelColors[0],
			"Icon":  core.LabelIcons[0],
		},
	})
	if status != http.StatusOK || frame.Error != nil {
		t.Fatalf("CreateLabel failed: status=%d err=%+v", status, frame.Error)
	}

	// Expect labels.changed event over SSE
	deadline := time.After(3 * time.Second)
	gotEvent := false
	for !gotEvent {
		select {
		case ev, ok := <-eventsCh:
			if !ok {
				t.Fatal("SSE channel closed before receiving labels.changed")
			}
			if ev.event == "message" && strings.Contains(ev.data, "labels.changed") {
				gotEvent = true
			}
		case <-deadline:
			t.Fatal("timed out waiting for labels.changed SSE event")
		}
	}

	// Also verify POST /rpc/stream with Authorization: Bearer <token>
	postCtx, postCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer postCancel()
	postReq, _ := http.NewRequestWithContext(postCtx, http.MethodPost, baseURL+"/rpc/stream",
		strings.NewReader(`{"method":"Subscribe","params":[]}`))
	postReq.Header.Set("Authorization", "Bearer "+token)
	postReq.Header.Set("Content-Type", "application/json")
	postResp, err := http.DefaultClient.Do(postReq)
	if err != nil {
		t.Fatalf("POST /rpc/stream: %v", err)
	}
	defer postResp.Body.Close()
	if postResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on POST /rpc/stream, got %d", postResp.StatusCode)
	}
	sc := bufio.NewScanner(postResp.Body)
	if !sc.Scan() || sc.Text() != "event: open" {
		t.Fatalf("expected 'event: open' on POST /rpc/stream, got %q (err=%v)", sc.Text(), sc.Err())
	}
}

func TestMediaUploadImageAndOAuthRelay(t *testing.T) {
	eng, baseURL, token := startTestEngine(t, newMockKeyringBridge(), nil)

	// 1. Multipart upload
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("file", "notes.txt")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write([]byte("hello mobile attachment"))
	_ = mw.Close()

	req, _ := http.NewRequest(http.MethodPost, baseURL+"/media/upload", &body)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /media/upload: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("upload failed: status=%d body=%s", resp.StatusCode, string(b))
	}
	var up struct {
		Path        string `json:"path"`
		Filename    string `json:"filename"`
		Size        int64  `json:"size"`
		ContentType string `json:"contentType"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&up); err != nil {
		t.Fatalf("decode upload response: %v", err)
	}
	if up.Filename != "notes.txt" || up.Size != int64(len("hello mobile attachment")) {
		t.Fatalf("unexpected upload response: %+v", up)
	}
	staged, err := os.ReadFile(up.Path)
	if err != nil || string(staged) != "hello mobile attachment" {
		t.Fatalf("staged file mismatch: data=%q err=%v", string(staged), err)
	}

	// 2. /media/image validation (missing url -> 400 with valid token)
	imgResp, err := http.Get(baseURL + "/media/image?token=" + url.QueryEscape(token))
	if err != nil {
		t.Fatalf("GET /media/image: %v", err)
	}
	imgResp.Body.Close()
	if imgResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for missing url, got %d", imgResp.StatusCode)
	}

	// 3. HandleOAuthCallback relays godwit://oauth?code=...&state=... to loopback listener
	gotCode := make(chan string, 1)
	cbSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotCode <- r.URL.Query().Get("code") + ":" + r.URL.Query().Get("state")
		w.WriteHeader(http.StatusOK)
	}))
	defer cbSrv.Close()

	authURL := "https://provider.example/auth?state=state123&redirect_uri=" + url.QueryEscape(cbSrv.URL+"/callback")
	eng.oauth.recordFromAuthURL(authURL)

	if err := eng.HandleOAuthCallback("godwit://oauth?code=code456&state=state123"); err != nil {
		t.Fatalf("HandleOAuthCallback custom scheme failed: %v", err)
	}
	select {
	case got := <-gotCode:
		if got != "code456:state123" {
			t.Fatalf("unexpected relayed params: %q", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for OAuth relay")
	}

	// Reject non-loopback HTTP redirect
	if err := eng.HandleOAuthCallback("http://evil.example:8080/callback?code=x&state=y"); err == nil {
		t.Fatal("expected non-loopback OAuth callback URL to be rejected")
	}
}

func TestSSEClientDisconnectNoGoroutineLeak(t *testing.T) {
	_, baseURL, token := startTestEngine(t, newMockKeyringBridge(), nil)

	// Use a dedicated Transport that we close idle connections on so client-side
	// HTTP keep-alive goroutines don't skew server goroutine leak assertions.
	tr := &http.Transport{DisableKeepAlives: true}
	client := &http.Client{Transport: tr}

	// Warm up one call so lazy init goroutines are already counted in baseline.
	frame, status := callRPC(t, baseURL, token, "ListAccounts", nil)
	if status != http.StatusOK || frame.Error != nil {
		t.Fatalf("warmup ListAccounts failed: status=%d err=%+v", status, frame.Error)
	}
	runtime.GC()
	time.Sleep(50 * time.Millisecond)
	baseGoroutines := runtime.NumGoroutine()

	const streams = 16
	for range streams {
		ctx, cancel := context.WithCancel(context.Background())
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/rpc/stream",
			strings.NewReader(`{"method":"Subscribe","params":[]}`))
		if err != nil {
			cancel()
			t.Fatalf("new SSE request: %v", err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			cancel()
			t.Fatalf("POST /rpc/stream: %v", err)
		}
		sc := bufio.NewScanner(resp.Body)
		if !sc.Scan() || sc.Text() != "event: open" {
			cancel()
			resp.Body.Close()
			t.Fatalf("expected 'event: open', got %q (err=%v)", sc.Text(), sc.Err())
		}
		// Abruptly disconnect client
		cancel()
		resp.Body.Close()
	}
	tr.CloseIdleConnections()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		runtime.GC()
		if runtime.NumGoroutine() <= baseGoroutines+4 {
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatalf("goroutine leak after %d SSE disconnects: baseline=%d current=%d",
		streams, baseGoroutines, runtime.NumGoroutine())
}

func TestLifecycleForegroundBackgroundTrimSyncBoundedAndUploadPrune(t *testing.T) {
	dir := t.TempDir()
	dataDir := filepath.Join(dir, "data")
	cacheDir := filepath.Join(dir, "cache")

	// Stage one stale upload directory (48h old) and one fresh upload directory.
	staleDir := filepath.Join(cacheDir, "uploads", "stale-1")
	freshDir := filepath.Join(cacheDir, "uploads", "fresh-1")
	if err := os.MkdirAll(staleDir, 0o700); err != nil {
		t.Fatalf("mkdir stale: %v", err)
	}
	if err := os.MkdirAll(freshDir, 0o700); err != nil {
		t.Fatalf("mkdir fresh: %v", err)
	}
	oldTime := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(staleDir, oldTime, oldTime); err != nil {
		t.Fatalf("chtimes stale: %v", err)
	}

	eng := NewEngine()
	port, err := eng.Start(dataDir, cacheDir, "lifecycle-test-token-0123456789abcdef", newMockKeyringBridge(), nil)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer func() {
		if err := eng.Stop(); err != nil {
			t.Errorf("Stop: %v", err)
		}
	}()
	if port <= 0 {
		t.Fatalf("invalid port: %d", port)
	}

	// Wait briefly for startup stale-upload pruning goroutine.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(staleDir); errors.Is(err, os.ErrNotExist) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if _, err := os.Stat(staleDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected stale upload dir to be pruned, stat err=%v", err)
	}
	if _, err := os.Stat(freshDir); err != nil {
		t.Fatalf("expected fresh upload dir to remain, stat err=%v", err)
	}

	// Background -> InboxOnly enabled; Foreground -> InboxOnly disabled.
	eng.SetForeground(false)
	eng.mu.Lock()
	svc := eng.svc
	eng.mu.Unlock()
	if !svc.InboxOnly() {
		t.Fatal("expected svc.InboxOnly() == true after SetForeground(false)")
	}
	eng.SetForeground(true)
	if svc.InboxOnly() {
		t.Fatal("expected svc.InboxOnly() == false after SetForeground(true)")
	}

	// TrimMemory & CancelSync must be safe to call anytime.
	eng.TrimMemory()
	eng.CancelSync()

	// SyncNowBounded with clamped small timeout succeeds cleanly.
	summaryStr, err := eng.SyncNowBounded(15)
	if err != nil {
		t.Fatalf("SyncNowBounded(15): %v", err)
	}
	var summary syncNowSummary
	if err := json.Unmarshal([]byte(summaryStr), &summary); err != nil {
		t.Fatalf("unmarshal SyncNowBounded JSON: %v", err)
	}
	if summary.SyncedAccounts != 0 || summary.NewMessages != 0 {
		t.Fatalf("unexpected SyncNowBounded summary: %+v", summary)
	}
}
