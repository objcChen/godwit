import { useRef, useState } from 'react';
import type React from 'react';

export interface SwipeBackOptions {
  /** Called when the user completes a left-edge swipe right (or swipe left when direction='left'). */
  onBack: () => void;
  /** Disable gesture handling when inactive. */
  enabled?: boolean;
  /** Maximum x coordinate from left edge to start a back swipe (default 36px). Ignored for direction='left'. */
  edgeWidth?: number;
  /** Minimum horizontal travel in px to commit back navigation (default 72px). */
  threshold?: number;
  /** 'right' for left-edge swipe back (default), 'left' for closing a left drawer. */
  direction?: 'right' | 'left';
}

export interface SwipeBackResult {
  bind: {
    onTouchStart: (e: React.TouchEvent) => void;
    onTouchMove: (e: React.TouchEvent) => void;
    onTouchEnd: () => void;
    onTouchCancel: () => void;
  };
  /** Visual horizontal offset in px while dragging (0 when idle). */
  offsetX: number;
  /** True while actively dragging horizontally. */
  dragging: boolean;
}

export function useSwipeBack({
  onBack,
  enabled = true,
  edgeWidth = 36,
  threshold = 72,
  direction = 'right',
}: SwipeBackOptions): SwipeBackResult {
  const startRef = useRef<{ x: number; y: number; t: number; locked: 'h' | 'v' | null } | null>(null);
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const reset = () => {
    startRef.current = null;
    setDragging(false);
    setOffsetX(0);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (!enabled || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (direction === 'right' && touch.clientX > edgeWidth) {
      startRef.current = null;
      return;
    }
    startRef.current = { x: touch.clientX, y: touch.clientY, t: Date.now(), locked: null };
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const s = startRef.current;
    if (!enabled || !s || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - s.x;
    const dy = touch.clientY - s.y;

    if (s.locked === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      const isExpectedDir = direction === 'right' ? dx > 0 : dx < 0;
      if (isExpectedDir && Math.abs(dx) > Math.abs(dy) * 1.35) {
        s.locked = 'h';
        setDragging(true);
      } else {
        s.locked = 'v';
        return;
      }
    }

    if (s.locked !== 'h') return;
    const clamped = direction === 'right' ? Math.max(0, dx) : Math.min(0, dx);
    setOffsetX(clamped);
  };

  const onTouchEnd = () => {
    const s = startRef.current;
    if (!s || s.locked !== 'h') {
      reset();
      return;
    }
    const elapsed = Math.max(1, Date.now() - s.t);
    const travel = Math.abs(offsetX);
    const velocity = travel / elapsed; // px per ms
    const shouldBack = travel >= threshold || (travel >= 36 && velocity >= 0.45);
    reset();
    if (shouldBack) {
      onBack();
    }
  };

  return {
    bind: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: reset,
    },
    offsetX,
    dragging,
  };
}
