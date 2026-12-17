package live

import "testing"

func TestSoftBumpDoesNotIncrementShape(t *testing.T) {
	SetSuspended(false)
	rev0 := rev.Peek()
	shape0 := shape.Peek()

	SoftBump()
	if rev.Peek() != rev0+1 {
		t.Fatalf("rev = %d, want %d", rev.Peek(), rev0+1)
	}
	if shape.Peek() != shape0 {
		t.Fatalf("shape incremented on SoftBump: got %d, want %d", shape.Peek(), shape0)
	}

	Bump()
	if shape.Peek() != shape0+1 {
		t.Fatalf("shape = %d, want %d after Bump", shape.Peek(), shape0+1)
	}
}

func TestPostRespectsSoftBumpAndSkipBump(t *testing.T) {
	SetSuspended(false)
	post := Post(func(fn func()) { fn() })

	rev0, shape0 := rev.Peek(), shape.Peek()
	post(func() { SkipBump() })
	if rev.Peek() != rev0 || shape.Peek() != shape0 {
		t.Fatalf("SkipBump still bumped: rev %d->%d, shape %d->%d", rev0, rev.Peek(), shape0, shape.Peek())
	}

	post(func() { SoftBump() })
	if rev.Peek() != rev0+1 || shape.Peek() != shape0 {
		t.Fatalf("SoftBump in Post should bump rev once without shape: rev %d->%d, shape %d->%d", rev0, rev.Peek(), shape0, shape.Peek())
	}

	post(func() {})
	if rev.Peek() != rev0+2 || shape.Peek() != shape0+1 {
		t.Fatalf("normal Post should bump rev and shape once: rev %d->%d, shape %d->%d", rev0, rev.Peek(), shape0, shape.Peek())
	}
}

func TestSetSuspendedCoalescesOffScreenBumps(t *testing.T) {
	SetSuspended(false)
	defer SetSuspended(false)

	rev0, shape0 := rev.Peek(), shape.Peek()
	SetSuspended(true)
	for range 10 {
		Bump()
		SoftBump()
	}
	if rev.Peek() != rev0 || shape.Peek() != shape0 {
		t.Fatalf("bumps fired while suspended: rev %d->%d, shape %d->%d", rev0, rev.Peek(), shape0, shape.Peek())
	}

	SetSuspended(false)
	if rev.Peek() != rev0+1 || shape.Peek() != shape0+1 {
		t.Fatalf("resume should flush exactly one coalesced Bump: rev %d->%d, shape %d->%d", rev0, rev.Peek(), shape0, shape.Peek())
	}

	// Only soft bumps while suspended flush a single SoftBump on resume.
	rev1, shape1 := rev.Peek(), shape.Peek()
	SetSuspended(true)
	for range 5 {
		SoftBump()
	}
	SetSuspended(false)
	if rev.Peek() != rev1+1 || shape.Peek() != shape1 {
		t.Fatalf("soft-only resume should flush SoftBump without shape: rev %d->%d, shape %d->%d", rev1, rev.Peek(), shape1, shape.Peek())
	}
}
