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
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/godwit-email/godwit/core"
	"github.com/godwit-email/godwit/core/events"
)

const engineVersion = "0.1.0-mobile"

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
	cancel   context.CancelFunc
	svc      *core.Service
	notifier NotifierBridge
	oauth    *oauthTracker

	ln     net.Listener
	srv    *http.Server
	wg     sync.WaitGroup
	notMu  sync.Mutex
	seenID map[int64]struct{}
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

	globalKeyringProxy.set(newBridgeKeyring(keyring))

	ctx, cancel := context.WithCancel(context.Background())
	svc, err := core.New(ctx, core.Options{
		DataDir:       dataDir,
		AutoSync:      true,
		LabelMail:     true,
		SecurityMail:  true,
		SummarizeMail: true,
		Keyring:       globalKeyringProxy,
		AppVersion:    engineVersion,
	})
	if err != nil {
		cancel()
		return 0, fmt.Errorf("godwitmobile: init core.Service: %w", err)
	}

	uiCtx := core.WithUISession(ctx, svc)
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
		ReadHeaderTimeout: 15 * time.Second,
	}

	e.running = true
	e.port = port
	e.dataDir = dataDir
	e.cacheDir = cacheDir
	e.token = token
	e.ctx = ctx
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
	e.srv = nil
	e.ln = nil
	e.svc = nil
	e.notifier = nil
	e.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	var shutdownErr error
	if srv != nil {
		sctx, scancel := context.WithTimeout(context.Background(), 3*time.Second)
		if err := srv.Shutdown(sctx); err != nil && !errors.Is(err, http.ErrServerClosed) {
			shutdownErr = err
			_ = srv.Close()
		}
		scancel()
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

// SyncNow triggers a sync pass across all non-local accounts, collects newly
// arrived unread messages, invokes NotifierBridge.NotifyNewMail for each new
// message (when configured), and returns a JSON summary string.
func (e *Engine) SyncNow() (string, error) {
	e.mu.Lock()
	svc := e.svc
	notifier := e.notifier
	baseCtx := e.ctx
	e.mu.Unlock()

	if svc == nil || baseCtx == nil {
		return "", errors.New("godwitmobile: engine is not running")
	}

	ctx, cancel := context.WithTimeout(baseCtx, 2*time.Minute)
	defer cancel()

	ch, unsub := svc.Subscribe()
	defer unsub()

	var arrivalMu sync.Mutex
	var arrived []struct {
		accountID int64
		msgID     int64
	}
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
						arrived = append(arrived, struct {
							accountID int64
							msgID     int64
						}{accountID: ev.AccountID, msgID: mid})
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

	summary := syncNowSummary{
		Items:  []syncNowItem{},
		Errors: []string{},
	}
	for _, acc := range accounts {
		if acc.Kind == core.KindLocalArchive {
			continue
		}
		summary.SyncedAccounts++
		if err := svc.SyncNow(ctx, acc.ID); err != nil {
			summary.Errors = append(summary.Errors, fmt.Sprintf("%s: %s", acc.Email, svc.Redact(err.Error())))
		}
	}

	// Drain briefly so any final bus events published right at SyncNow end are captured.
	time.Sleep(50 * time.Millisecond)
	close(stopCollect)
	<-collectDone

	arrivalMu.Lock()
	snapshot := append([]struct {
		accountID int64
		msgID     int64
	}(nil), arrived...)
	arrivalMu.Unlock()

	seenInPass := make(map[int64]struct{}, len(snapshot))
	for _, a := range snapshot {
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
			for _, mid := range ev.MessageIDs {
				if !e.markNotified(mid) {
					continue
				}
				item, ok := e.describeUnreadMessage(ctx, svc, ev.AccountID, mid)
				if !ok {
					continue
				}
				notifier.NotifyNewMail(item.AccountID, item.MessageID, item.Sender, item.Subject, item.Snippet)
			}
		}
	}
}
