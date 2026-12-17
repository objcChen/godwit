package godwitmobile

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// DefaultOAuthScheme is the custom URL scheme registered by Godwit mobile shells.
const DefaultOAuthScheme = "godwit"

type oauthFlowEntry struct {
	redirectURI string
	expiresAt   time.Time
}

// oauthTracker remembers state -> loopback redirect_uri mappings observed from
// BeginOAuth so that custom-scheme callbacks (godwit://oauth?code=...&state=...)
// captured by native shells can be relayed into core/auth.Flow's loopback listener.
type oauthTracker struct {
	mu      sync.Mutex
	byState map[string]oauthFlowEntry
}

func newOAuthTracker() *oauthTracker {
	return &oauthTracker{byState: make(map[string]oauthFlowEntry)}
}

func (t *oauthTracker) recordFromAuthURL(authURL string) {
	u, err := url.Parse(authURL)
	if err != nil {
		return
	}
	q := u.Query()
	state := q.Get("state")
	redir := q.Get("redirect_uri")
	if state == "" || redir == "" {
		return
	}
	if _, err := parseLoopbackCallback(redir); err != nil {
		return
	}
	now := time.Now()
	t.mu.Lock()
	for k, v := range t.byState {
		if now.After(v.expiresAt) {
			delete(t.byState, k)
		}
	}
	t.byState[state] = oauthFlowEntry{
		redirectURI: redir,
		expiresAt:   now.Add(15 * time.Minute),
	}
	t.mu.Unlock()
}

func (t *oauthTracker) lookup(state string) (string, bool) {
	if state == "" {
		return "", false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	entry, ok := t.byState[state]
	if !ok || time.Now().After(entry.expiresAt) {
		delete(t.byState, state)
		return "", false
	}
	return entry.redirectURI, true
}

func (t *oauthTracker) consume(state string) {
	if state == "" {
		return
	}
	t.mu.Lock()
	delete(t.byState, state)
	t.mu.Unlock()
}

// parseLoopbackCallback validates that rawURL points strictly to a loopback HTTP endpoint.
func parseLoopbackCallback(rawURL string) (*url.URL, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("oauth callback: invalid URL: %w", err)
	}
	if u.Scheme != "http" {
		return nil, errors.New("oauth callback: loopback redirect must use http")
	}
	host := u.Hostname()
	if host != "localhost" && host != "127.0.0.1" && host != "::1" {
		return nil, fmt.Errorf("oauth callback: non-loopback host %q rejected", host)
	}
	if u.Port() == "" {
		return nil, errors.New("oauth callback: missing loopback port")
	}
	return u, nil
}

// relay forwards a captured callback URL (either loopback http://localhost:<port>/...
// or custom scheme godwit://oauth?...) to the active core/auth.Flow loopback listener.
func (t *oauthTracker) relay(ctx context.Context, rawURL string) error {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return errors.New("oauth callback: empty URL")
	}
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return fmt.Errorf("oauth callback: invalid URL: %w", err)
	}

	state := parsed.Query().Get("state")
	var target *url.URL

	switch strings.ToLower(parsed.Scheme) {
	case "http":
		target, err = parseLoopbackCallback(rawURL)
		if err != nil {
			return err
		}
	case DefaultOAuthScheme, "https":
		// Custom scheme (godwit://oauth?code=...&state=...) or universal link:
		// look up the pending loopback listener by state.
		redir, ok := t.lookup(state)
		if !ok {
			return errors.New("oauth callback: no active flow matches state")
		}
		base, err := parseLoopbackCallback(redir)
		if err != nil {
			return err
		}
		base.RawQuery = parsed.RawQuery
		target = base
	default:
		return fmt.Errorf("oauth callback: unsupported scheme %q", parsed.Scheme)
	}

	// Normalize host to 127.0.0.1 so mobile DNS never interferes with loopback delivery.
	relayURL := *target
	relayURL.Host = net.JoinHostPort("127.0.0.1", target.Port())

	reqCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, relayURL.String(), nil)
	if err != nil {
		return fmt.Errorf("oauth callback: build relay request: %w", err)
	}
	client := &http.Client{
		Transport: &http.Transport{
			Proxy: nil, // Never route loopback OAuth callbacks through any proxy.
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("oauth callback: relay to loopback listener failed: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode >= 400 {
		return fmt.Errorf("oauth callback: listener rejected callback with HTTP %d", resp.StatusCode)
	}
	t.consume(state)
	return nil
}
