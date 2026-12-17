package core

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/godwit-email/godwit/core/store"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWorkerJitterSpreadAndTestBypass(t *testing.T) {
	// Short test durations (<1m) are returned unchanged.
	assert.Equal(t, 200*time.Millisecond, workerJitter(7, 200*time.Millisecond))
	assert.Equal(t, 30*time.Second, workerJitter(7, 30*time.Second))

	// Production durations (>=1m) are deterministic per account, bounded in [base, base+20%),
	// and spread across distinct accounts.
	base := 15 * time.Minute
	seen := map[time.Duration]bool{}
	for id := int64(1); id <= 11; id++ {
		d := workerJitter(id, base)
		assert.Equal(t, d, workerJitter(id, base), "deterministic for account %d", id)
		assert.GreaterOrEqual(t, d, base)
		assert.Less(t, d, base+base/5)
		seen[d] = true
	}
	assert.GreaterOrEqual(t, len(seen), 8, "11 accounts should spread across distinct jitter buckets")
}

func TestBuiltinTagCacheBoundedAndInvalidated(t *testing.T) {
	c := newBuiltinTagCache(3)
	for i := int64(1); i <= 5; i++ {
		c.put(tagCacheKey{id: i, codeMail: false}, []Tag{{Kind: "copy", Value: "123456"}})
	}
	assert.Equal(t, 3, c.order.Len(), "LRU must stay bounded at capacity")
	_, ok := c.get(tagCacheKey{id: 1, codeMail: false})
	assert.False(t, ok, "oldest entry evicted")
	tags, ok := c.get(tagCacheKey{id: 5, codeMail: false})
	require.True(t, ok)
	require.Len(t, tags, 1)
	// Returned slice must be a clone so caller mutations cannot corrupt the cache.
	tags[0].Value = "mutated"
	again, ok := c.get(tagCacheKey{id: 5, codeMail: false})
	require.True(t, ok)
	assert.Equal(t, "123456", again[0].Value)
}

func TestAppleIntelligenceAsyncRefreshNonBlocking(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fake helper is Unix-only")
	}
	old := appleIntelligenceRecheck
	appleIntelligenceRecheck = 20 * time.Millisecond
	t.Cleanup(func() { appleIntelligenceRecheck = old })

	dir := t.TempDir()
	flag := filepath.Join(dir, "ready")
	helper := filepath.Join(dir, "helper")
	// First run is fast; second run sleeps 150ms to verify stale Available() returns immediately.
	script := "#!/bin/sh\nif [ -e " + flag + " ]; then sleep 0.15; echo '{\"available\":true}'; else echo '{\"available\":false}'; fi\n"
	require.NoError(t, os.WriteFile(helper, []byte(script), 0o755))

	d := NewDefaultAppleIntelligence(helper, "test")
	assert.False(t, d.Available(), "initial cold probe returns false")

	require.NoError(t, os.WriteFile(flag, nil, 0o644))
	time.Sleep(30 * time.Millisecond) // expire cache

	start := time.Now()
	got := d.Available()
	elapsed := time.Since(start)
	assert.False(t, got, "stale read returns cached value immediately while async refresh runs")
	assert.Less(t, elapsed, 50*time.Millisecond, "stale Available() must not block on helper subprocess")

	require.Eventually(t, func() bool {
		return d.Available()
	}, 2*time.Second, 20*time.Millisecond, "async refresh updates cached availability")
}

func TestJanitorNextWaitSleepsUntilDue(t *testing.T) {
	now := time.Now()
	var j janitor
	assert.Equal(t, hookPoll, j.nextWait(now), "zero deadlines run at initial hookPoll")

	j.events = now.Add(7 * 24 * time.Hour)
	j.aiCache = now.Add(30 * 24 * time.Hour)
	assert.Equal(t, janitorMaxWait, j.nextWait(now), "far deadlines clamp to janitorMaxWait")

	j.events = now.Add(2 * time.Minute)
	assert.InDelta(t, (2 * time.Minute).Seconds(), j.nextWait(now).Seconds(), 1.0)

	j.events = now.Add(-time.Second)
	assert.Equal(t, hookPoll, j.nextWait(now), "past deadlines clamp to hookPoll")
}

func TestEventsLogTypeMessageIndexUsedByPlanner(t *testing.T) {
	db, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "idx.db"))
	require.NoError(t, err)
	defer db.Close()

	rows, err := db.Query(t.Context(), "EXPLAIN QUERY PLAN SELECT 1 FROM events_log WHERE type = 'message.received' AND message_id = 42")
	require.NoError(t, err)
	var plan strings.Builder
	for _, r := range rows.Values {
		for _, cell := range r {
			plan.WriteString(store.Str(cell))
			plan.WriteByte(' ')
		}
	}
	assert.Contains(t, plan.String(), "events_log_type_message", "events_log lookup must use covering index")
}

func TestSyncSemaphoreBoundsBackgroundConcurrency(t *testing.T) {
	sem := make(chan struct{}, 2)
	s := &Service{syncSem: sem}
	var inFlight, maxSeen atomic.Int32
	done := make(chan struct{}, 4)

	// Fill both background slots and verify a 3rd blocks until a slot releases.
	for range 2 {
		sem <- struct{}{}
		inFlight.Add(1)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	go func() {
		defer func() { done <- struct{}{} }()
		// Trying to enter background syncNow with full sem must wait and respect ctx cancellation.
		err := s.syncNow(ctx, 999, false, nil)
		assert.ErrorIs(t, err, context.DeadlineExceeded)
	}()
	<-done
	maxSeen.Store(inFlight.Load())
	assert.Equal(t, int32(2), maxSeen.Load())
	for range 2 {
		<-sem
	}
}
