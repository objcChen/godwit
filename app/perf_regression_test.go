package app

import (
	"testing"

	"github.com/egoist/mygo/ui"
	"github.com/godwit-email/godwit/core/events"
	"github.com/godwit-email/godwit/internal/live"
)

func TestLRUPutBoundsAndEvictsOldest(t *testing.T) {
	m := map[string]int{}
	var order []string
	lruPut(m, &order, 3, "a", 1)
	lruPut(m, &order, 3, "b", 2)
	lruPut(m, &order, 3, "c", 3)
	lruTouch(&order, "a") // "b" is now least recently used
	lruPut(m, &order, 3, "d", 4)

	if len(m) != 3 {
		t.Fatalf("len = %d, want 3", len(m))
	}
	if _, ok := m["b"]; ok {
		t.Fatal("expected least-recently-used key 'b' to be evicted")
	}
	for _, k := range []string{"a", "c", "d"} {
		if _, ok := m[k]; !ok {
			t.Fatalf("expected key %q to remain", k)
		}
	}
}

func TestSyncStartedBatchAvoidsShapeRebuildOnMailPage(t *testing.T) {
	h, acc := withAccount(t)
	h.app.route.Page = PageMail
	shapeBefore := live.Shape()

	h.app.onEvents([]events.Event{
		{Type: events.SyncStarted, AccountID: acc.ID},
		{Type: events.SyncStarted, AccountID: acc.ID + 1},
	})
	if live.Shape() != shapeBefore {
		t.Fatalf("SyncStarted batch rebuilt live.Page shape: %d -> %d", shapeBefore, live.Shape())
	}
	if !h.app.syncing[acc.ID] || !h.app.syncing[acc.ID+1] {
		t.Fatalf("expected both accounts marked syncing, got %v", h.app.syncing)
	}
}

func TestSetOffScreenSuspendsAndReleasesCaches(t *testing.T) {
	h := newHarness(t)
	h.until("loaded", func() bool { return h.app.loaded })
	a := h.app

	a.mail.avatars = map[string]*listAvatar{"alice@example.com": {}}
	a.mail.avatarOrder = []string{"alice@example.com"}
	a.contacts().avatars = map[string]*contactAvatar{"bob@example.com\x001": {}}
	a.contacts().avatarOrder = []string{"bob@example.com\x001"}
	a.palette.cards = map[int64]*palCard{1: {}}
	a.palette.cardsOrder = []int64{1}
	a.typeIcons = map[string]ui.ImageSource{"pdf": nil}
	a.typeIconsOrder = []string{"pdf"}

	a.SetOffScreen(true)
	if !live.Suspended() {
		t.Fatal("expected live to be suspended while off-screen")
	}
	if len(a.mail.avatars) != 0 || len(a.contacts().avatars) != 0 || len(a.palette.cards) != 0 || len(a.typeIcons) != 0 {
		t.Fatal("expected off-screen caches to be cleared")
	}

	a.SetOffScreen(false)
	if live.Suspended() {
		t.Fatal("expected live to resume when returning on-screen")
	}
}
