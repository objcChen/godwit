// Package godwitmobile provides the gomobile-bindable embedded Go mail engine
// for Godwit on iOS and Android.
package godwitmobile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo/plugins/sqlite"
	"github.com/godwit-email/godwit/core"
	"github.com/godwit-email/godwit/core/events"
)

const (
	engineVersion       = "0.1.0-mobile"
	defaultSyncTimeoutS = 90
	minSyncTimeoutS     = 5
	maxSyncTimeoutS     = 180
	maxSyncConcurrency  = 3
	maxNotifyPerSync    = 50
	maxNotifyPerEvent   = 10
	trimMinInterval     = 5 * time.Second
	staleUploadMaxAge   = 24 * time.Hour
)

// Engine owns the embedded Godwit core.Service and in-process loopback HTTP/SSE
// JSON-RPC server for the mobile app.
type Engine struct {
	mu       sync.Mutex
	running  bool
	port     int
	dataDir  string
	cacheDir string
	token    string

	ctx      context.Context
	uiCtx    context.Context
	cancel   context.CancelFunc
	svc      *core.Service
	notifier NotifierBridge
	oauth    *oauthTracker

	ln     net.Listener
	srv    *http.Server
	wg     sync.WaitGroup
	notMu  sync.Mutex
	seenID map[int64]struct{}

	syncMu       sync.Mutex
	syncCancelMu sync.Mutex
	syncCancel   context.CancelFunc

	trimMu   sync.Mutex
	lastTrim time.Time
}

// NewEngine constructs an idle Engine. Call Start to initialize storage and
// bind the loopback server.
func NewEngine() *Engine {
	return &Engine{
		oauth:  newOAuthTracker(),
		seenID: make(map[int64]struct{}),
	}
}

// Start initializes the embedded core.Service and binds the loopback HTTP/SSE
// JSON-RPC server on 127.0.0.1:0. Returns the bound TCP port.
func (e *Engine) Start(dataDir string, cacheDir string, token string, keyring KeyringBridge, notifier NotifierBridge) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if e.running {
		return e.port, nil
	}
	dataDir = strings.TrimSpace(dataDir)
	if dataDir == "" {
		return 0, errors.New("godwitmobile: dataDir must not be empty")
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return 0, errors.New("godwitmobile: auth token must not be empty")
	}
	cacheDir = strings.TrimSpace(cacheDir)
	if cacheDir == "" {
		cacheDir = filepath.Join(dataDir, "cache")
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return 0, fmt.Errorf("godwitmobile: create dataDir: %w", err)
	}
	if err := os.MkdirAll(cacheDir, 0o700); err != nil {
		return 0, fmt.Errorf("godwitmobile: create cacheDir: %w", err)
	}

	kr := newBridgeKeyring(keyring)
	globalKeyringProxy.set(kr)
	if err := consumeSeedKeyring(dataDir, kr); err != nil {
		return 0, fmt.Errorf("godwitmobile: import seed keyring: %w", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	svc, err := core.New(ctx, core.Options{
		DataDir:        dataDir,
		AutoSync:       true,
		LabelMail:      true,
		SecurityMail:   true,
		SummarizeMail:  true,
		Keyring:        globalKeyringProxy,
		LookupTXT:      mobileLookupTXT,
		AppVersion:     engineVersion,
		SystemLanguage: detectMobileSystemLanguage(),
	})
	if err != nil {
		cancel()
		return 0, fmt.Errorf("godwitmobile: init core.Service: %w", err)
	}

	uiCtx := core.WithUISession(ctx, svc)
	// If settings migrated from macOS selected the macOS-only system-translation
	// plugin, automatically clear it on mobile when no SystemTranslator exists so
	// translation seamlessly falls back to the configured LLM model.
	if svc.SystemTranslator() == nil {
		if st, serr := svc.GetSettings(uiCtx); serr == nil && st.Translator == "plugin/system-translation" {
			st.Translator = ""
			_, _ = svc.SetSettings(uiCtx, st)
		}
	}
	_ = svc.SetUIForeground(uiCtx, true)
	svc.SetInboxOnly(false)
	api, err := newHTTPServer(e, svc, uiCtx, token, cacheDir, e.oauth)
	if err != nil {
		_ = svc.Close()
		cancel()
		return 0, err
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = svc.Close()
		cancel()
		return 0, fmt.Errorf("godwitmobile: listen loopback: %w", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port

	srv := &http.Server{
		Handler:           api.handler(),
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    64 << 10,
	}

	e.running = true
	e.port = port
	e.dataDir = dataDir
	e.cacheDir = cacheDir
	e.token = token
	e.ctx = ctx
	e.uiCtx = uiCtx
	e.cancel = cancel
	e.svc = svc
	e.notifier = notifier
	e.ln = ln
	e.srv = srv
	e.notMu.Lock()
	e.seenID = make(map[int64]struct{})
	e.notMu.Unlock()

	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		_ = srv.Serve(ln)
	}()

	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		pruneStaleUploads(cacheDir, staleUploadMaxAge)
	}()

	if notifier != nil {
		e.wg.Add(1)
		go e.watchNewMail(ctx, svc, notifier)
	}

	return port, nil
}

// Stop gracefully shuts down the loopback server, background listeners, and
// core.Service. Safe to call multiple times.
func (e *Engine) Stop() error {
	e.mu.Lock()
	if !e.running {
		e.mu.Unlock()
		return nil
	}
	e.running = false
	e.port = 0
	cancel := e.cancel
	srv := e.srv
	ln := e.ln
	svc := e.svc
	e.cancel = nil
	e.uiCtx = nil
	e.srv = nil
	e.ln = nil
	e.svc = nil
	e.notifier = nil
	e.mu.Unlock()

	e.CancelSync()
	if cancel != nil {
		cancel()
	}
	var shutdownErr error
	if srv != nil {
		// Give active handlers a brief window to finish writing responses after
		// ctx cancellation, then force-close any lingering StateNew/keep-alive
		// loopback sockets so mobile shutdown never stalls for seconds.
		sctx, scancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
		err := srv.Shutdown(sctx)
		scancel()
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			closeSrvErr := srv.Close()
			if !errors.Is(err, context.DeadlineExceeded) {
				shutdownErr = err
			} else if closeSrvErr != nil && !errors.Is(closeSrvErr, http.ErrServerClosed) {
				shutdownErr = closeSrvErr
			}
		}
	}
	if ln != nil {
		_ = ln.Close()
	}
	e.wg.Wait()

	var closeErr error
	if svc != nil {
		closeErr = svc.Close()
	}
	return errors.Join(shutdownErr, closeErr)
}

// Port returns the currently bound loopback TCP port, or 0 if not running.
func (e *Engine) Port() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.port
}

// Version returns the embedded mobile engine version string.
func (e *Engine) Version() string {
	return engineVersion
}

// SetForeground notifies the embedded engine whether the mobile app is in the
// foreground or background. When backgrounded, sync rounds are narrowed to
// inbox-only and cached SQLite/Go heap memory is trimmed to reduce battery and
// Jetsam/LMK pressure.
func (e *Engine) SetForeground(on bool) {
	e.mu.Lock()
	running := e.running
	svc := e.svc
	uiCtx := e.uiCtx
	e.mu.Unlock()
	if !running || svc == nil || uiCtx == nil {
		return
	}
	_ = svc.SetUIForeground(uiCtx, on)
	svc.SetInboxOnly(!on)
	if !on {
		e.TrimMemory()
	}
}

// TrimMemory releases unused SQLite page cache memory and returns free Go heap
// pages back to the mobile OS. Rate-limited to avoid GC thrashing on rapid OS
// callbacks.
func (e *Engine) TrimMemory() {
	sqlite.FlushAndReleaseAll()

	e.trimMu.Lock()
	now := time.Now()
	shouldFreeOS := now.Sub(e.lastTrim) >= trimMinInterval
	if shouldFreeOS {
		e.lastTrim = now
	}
	e.trimMu.Unlock()

	if shouldFreeOS {
		debug.FreeOSMemory()
	}
}

// CancelSync immediately cancels any in-flight SyncNow or SyncNowBounded call
// (e.g., when iOS BGAppRefreshTask expires or Android WorkManager stops).
func (e *Engine) CancelSync() {
	e.syncCancelMu.Lock()
	cancel := e.syncCancel
	e.syncCancelMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

type syncNowItem struct {
	AccountID int64  `json:"accountId"`
	MessageID int64  `json:"messageId"`
	Sender    string `json:"sender"`
	Subject   string `json:"subject"`
	Snippet   string `json:"snippet"`
}

type syncNowSummary struct {
	SyncedAccounts int           `json:"syncedAccounts"`
	NewMessages    int           `json:"newMessages"`
	Items          []syncNowItem `json:"items"`
	Errors         []string      `json:"errors"`
}

// SyncNow triggers a sync pass across all non-local accounts with the default
// bounded timeout, collects newly arrived unread messages, invokes
// NotifierBridge.NotifyNewMail for each new message (when configured), and
// returns a JSON summary string.
func (e *Engine) SyncNow() (string, error) {
	return e.SyncNowBounded(defaultSyncTimeoutS)
}

// SyncNowBounded triggers a concurrency-capped, timeout-bounded sync pass across
// all non-local accounts. Overlapping calls serialize cleanly, and CancelSync
// aborts the active pass immediately.
func (e *Engine) SyncNowBounded(timeoutSeconds int) (string, error) {
	if timeoutSeconds <= 0 {
		timeoutSeconds = defaultSyncTimeoutS
	} else if timeoutSeconds < minSyncTimeoutS {
		timeoutSeconds = minSyncTimeoutS
	} else if timeoutSeconds > maxSyncTimeoutS {
		timeoutSeconds = maxSyncTimeoutS
	}

	e.syncMu.Lock()
	defer e.syncMu.Unlock()

	e.mu.Lock()
	svc := e.svc
	notifier := e.notifier
	baseCtx := e.ctx
	e.mu.Unlock()

	if svc == nil || baseCtx == nil {
		return "", errors.New("godwitmobile: engine is not running")
	}

	ctx, cancel := context.WithTimeout(baseCtx, time.Duration(timeoutSeconds)*time.Second)
	e.syncCancelMu.Lock()
	e.syncCancel = cancel
	e.syncCancelMu.Unlock()
	defer func() {
		e.syncCancelMu.Lock()
		e.syncCancel = nil
		e.syncCancelMu.Unlock()
		cancel()
	}()

	ch, unsub := svc.Subscribe()
	defer unsub()

	type arrival struct {
		accountID int64
		msgID     int64
	}
	var arrivalMu sync.Mutex
	var arrived []arrival
	collectDone := make(chan struct{})
	stopCollect := make(chan struct{})
	go func() {
		defer close(collectDone)
		for {
			select {
			case ev, ok := <-ch:
				if !ok {
					return
				}
				if ev.Type == events.MessageReceived {
					arrivalMu.Lock()
					for _, mid := range ev.MessageIDs {
						if len(arrived) >= maxNotifyPerSync*4 {
							break
						}
						arrived = append(arrived, arrival{accountID: ev.AccountID, msgID: mid})
					}
					arrivalMu.Unlock()
				}
			case <-stopCollect:
				return
			case <-ctx.Done():
				return
			}
		}
	}()

	accounts, err := svc.ListAccounts(ctx)
	if err != nil {
		close(stopCollect)
		<-collectDone
		return "", err
	}

	var syncTargets []core.Account
	for _, acc := range accounts {
		if acc.Kind == core.KindLocalArchive {
			continue
		}
		syncTargets = append(syncTargets, acc)
	}

	summary := syncNowSummary{
		SyncedAccounts: len(syncTargets),
		Items:          []syncNowItem{},
		Errors:         []string{},
	}

	if len(syncTargets) > 0 {
		sem := make(chan struct{}, min(maxSyncConcurrency, len(syncTargets)))
		var errMu sync.Mutex
		var wg sync.WaitGroup
		for _, acc := range syncTargets {
			if ctx.Err() != nil {
				break
			}
			wg.Add(1)
			go func(acc core.Account) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
				case <-ctx.Done():
					return
				}
				defer func() { <-sem }()
				if err := svc.SyncNow(ctx, acc.ID); err != nil {
					errMu.Lock()
					summary.Errors = append(summary.Errors, fmt.Sprintf("%s: %s", acc.Email, svc.Redact(err.Error())))
					errMu.Unlock()
				}
			}(acc)
		}
		wg.Wait()
	}

	// Drain briefly so any final bus events published right at SyncNow end are captured.
	if ctx.Err() == nil {
		timer := time.NewTimer(50 * time.Millisecond)
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
		}
	}
	close(stopCollect)
	<-collectDone

	arrivalMu.Lock()
	snapshot := append([]arrival(nil), arrived...)
	arrivalMu.Unlock()

	seenInPass := make(map[int64]struct{}, len(snapshot))
	for _, a := range snapshot {
		if len(summary.Items) >= maxNotifyPerSync {
			break
		}
		if _, dup := seenInPass[a.msgID]; dup {
			continue
		}
		seenInPass[a.msgID] = struct{}{}
		item, ok := e.describeUnreadMessage(ctx, svc, a.accountID, a.msgID)
		if !ok {
			continue
		}
		summary.Items = append(summary.Items, item)
		if notifier != nil && e.markNotified(item.MessageID) {
			notifier.NotifyNewMail(item.AccountID, item.MessageID, item.Sender, item.Subject, item.Snippet)
		}
	}
	summary.NewMessages = len(summary.Items)

	raw, err := json.Marshal(summary)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// HandleOAuthCallback relays an OAuth redirect URL captured by the native shell
// into the active core/auth OAuth flow.
func (e *Engine) HandleOAuthCallback(rawURL string) error {
	e.mu.Lock()
	ctx := e.ctx
	e.mu.Unlock()
	if ctx == nil {
		ctx = context.Background()
	}
	return e.oauth.relay(ctx, rawURL)
}

func (e *Engine) markNotified(msgID int64) bool {
	e.notMu.Lock()
	defer e.notMu.Unlock()
	if _, already := e.seenID[msgID]; already {
		return false
	}
	if len(e.seenID) > 4096 {
		clear(e.seenID)
	}
	e.seenID[msgID] = struct{}{}
	return true
}

func (e *Engine) describeUnreadMessage(ctx context.Context, svc *core.Service, accountID, msgID int64) (syncNowItem, bool) {
	msg, err := svc.GetMessage(ctx, msgID, false)
	if err != nil {
		return syncNowItem{}, false
	}
	if slices.Contains(msg.Flags, "\\Seen") || msg.InJunk {
		return syncNowItem{}, false
	}
	sender := strings.TrimSpace(msg.FromName)
	if sender == "" {
		sender = strings.TrimSpace(msg.From)
	}
	return syncNowItem{
		AccountID: accountID,
		MessageID: msg.ID,
		Sender:    sender,
		Subject:   strings.TrimSpace(msg.Subject),
		Snippet:   strings.TrimSpace(msg.Snippet),
	}, true
}

func (e *Engine) watchNewMail(ctx context.Context, svc *core.Service, notifier NotifierBridge) {
	defer e.wg.Done()
	ch, unsub := svc.Subscribe()
	defer unsub()
	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-ch:
			if !ok {
				return
			}
			if ev.Type != events.MessageReceived {
				continue
			}
			notified := 0
			for _, mid := range ev.MessageIDs {
				if notified >= maxNotifyPerEvent {
					break
				}
				if !e.markNotified(mid) {
					continue
				}
				item, ok := e.describeUnreadMessage(ctx, svc, ev.AccountID, mid)
				if !ok {
					continue
				}
				notifier.NotifyNewMail(item.AccountID, item.MessageID, item.Sender, item.Subject, item.Snippet)
				notified++
			}
		}
	}
}

func detectMobileSystemLanguage() string {
	for _, k := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		v := strings.ToLower(strings.TrimSpace(os.Getenv(k)))
		if v == "" || v == "c" || v == "posix" {
			continue
		}
		if strings.HasPrefix(v, "zh") {
			if strings.Contains(v, "tw") || strings.Contains(v, "hk") || strings.Contains(v, "hant") {
				return "zh-Hant"
			}
			return "zh-Hans"
		}
		if idx := strings.IndexAny(v, "._@"); idx > 0 {
			return v[:idx]
		}
		return v
	}
	return "zh-Hans"
}

var dohHTTPClient = &http.Client{Timeout: 2500 * time.Millisecond}

// mobileLookupTXT resolves DNS TXT records (used by BIMI avatar lookup).
// On Android, /etc/resolv.conf does not exist so Go's pure-Go net.DefaultResolver.LookupTXT
// stalls for 5s against 127.0.0.1:53 on every domain. Use fast DNS-over-HTTPS instead.
func mobileLookupTXT(ctx context.Context, name string) ([]string, error) {
	if runtime.GOOS != "android" {
		return net.DefaultResolver.LookupTXT(ctx, name)
	}
	name = strings.TrimSpace(strings.TrimSuffix(name, "."))
	if name == "" {
		return nil, &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
	}
	endpoints := []string{
		"https://cloudflare-dns.com/dns-query?name=" + url.QueryEscape(name) + "&type=TXT",
		"https://dns.google/resolve?name=" + url.QueryEscape(name) + "&type=TXT",
	}
	var lastErr error
	for _, ep := range endpoints {
		reqCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, ep, nil)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		req.Header.Set("Accept", "application/dns-json")
		resp, err := dohHTTPClient.Do(req)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		var payload struct {
			Status int `json:"Status"`
			Answer []struct {
				Type int    `json:"type"`
				Data string `json:"data"`
			} `json:"Answer"`
		}
		decErr := json.NewDecoder(resp.Body).Decode(&payload)
		_ = resp.Body.Close()
		cancel()
		if decErr != nil {
			lastErr = decErr
			continue
		}
		if payload.Status == 3 { // NXDOMAIN
			return nil, &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
		}
		var out []string
		for _, ans := range payload.Answer {
			if ans.Type != 16 { // TXT
				continue
			}
			// DoH JSON wraps TXT chunks in quotes (e.g. "\"v=BIMI1; ...\"" or "\"part1\" \"part2\"")
			cleaned := strings.TrimSpace(ans.Data)
			if strings.HasPrefix(cleaned, `"`) && strings.HasSuffix(cleaned, `"`) && len(cleaned) >= 2 {
				cleaned = strings.ReplaceAll(cleaned[1:len(cleaned)-1], `" "`, "")
				cleaned = strings.ReplaceAll(cleaned, `\"`, `"`)
			}
			if cleaned != "" {
				out = append(out, cleaned)
			}
		}
		if len(out) == 0 {
			return nil, &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
		}
		return out, nil
	}
	if lastErr == nil {
		lastErr = &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
	}
	return nil, lastErr
}
