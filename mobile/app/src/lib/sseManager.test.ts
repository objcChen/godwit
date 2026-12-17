import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GodwitEvent } from '../types/godwit';
import type { StreamHandlers } from './rpc';
import { createSseLifecycleManager, type RefreshScope } from './sseManager';

describe('createSseLifecycleManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces a burst of 50 SSE mail events into a single folders+threads refresh', () => {
    let handlers: StreamHandlers<GodwitEvent> | null = null;
    const cancelSpy = vi.fn();
    const subscribe = vi.fn((h: StreamHandlers<GodwitEvent>) => {
      handlers = h;
      h.onOpen?.();
      return cancelSpy;
    });
    const refreshes: RefreshScope[] = [];

    const stop = createSseLifecycleManager({
      subscribe,
      onRefresh: (scope) => refreshes.push(scope),
      isHidden: () => false,
      isOnline: () => true,
      debounceMs: 300,
      maxWaitMs: 1000,
      registerLifecycleListeners: () => () => {},
    });

    expect(subscribe).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 50; i++) {
      handlers!.onMessage({ Type: i % 2 === 0 ? 'message.received' : 'flags.changed', AccountID: 1 });
    }

    // Before debounce elapses, no refresh has fired yet
    expect(refreshes).toHaveLength(0);

    vi.advanceTimersByTime(350);
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]).toEqual({ threads: true, folders: true, metadata: false });

    // An accounts.changed event escalates to full metadata refresh
    handlers!.onMessage({ Type: 'accounts.changed' });
    vi.advanceTimersByTime(350);
    expect(refreshes).toHaveLength(2);
    expect(refreshes[1]).toEqual({ threads: true, folders: false, metadata: true });

    stop();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('pauses SSE when hidden and resumes cleanly when visible without background reconnects', () => {
    let hidden = false;
    let onVis: (() => void) | null = null;
    let currentHandlers: StreamHandlers<GodwitEvent> | null = null;
    const cancelSpy = vi.fn();
    const subscribe = vi.fn((h: StreamHandlers<GodwitEvent>) => {
      currentHandlers = h;
      return cancelSpy;
    });
    const onResume = vi.fn();

    const stop = createSseLifecycleManager({
      subscribe,
      onRefresh: () => {},
      onResumeFromHidden: onResume,
      isHidden: () => hidden,
      isOnline: () => true,
      registerLifecycleListeners: (visCb) => {
        onVis = visCb;
        return () => {};
      },
    });

    expect(subscribe).toHaveBeenCalledTimes(1);

    // Go to background -> stream immediately cancelled
    hidden = true;
    onVis!();
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // Even after 60s in background, no reconnect attempts happen
    vi.advanceTimersByTime(60_000);
    expect(subscribe).toHaveBeenCalledTimes(1);

    // Return to foreground -> reconnects and fires onResumeFromHidden
    hidden = false;
    onVis!();
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(currentHandlers).not.toBeNull();

    stop();
  });

  it('backs off exponentially on SSE errors and resets backoff after onOpen', () => {
    let currentHandlers: StreamHandlers<GodwitEvent> | null = null;
    const subscribe = vi.fn((h: StreamHandlers<GodwitEvent>) => {
      currentHandlers = h;
      return () => {};
    });

    const stop = createSseLifecycleManager({
      subscribe,
      onRefresh: () => {},
      isHidden: () => false,
      isOnline: () => true,
      initialBackoffMs: 1000,
      maxBackoffMs: 8000,
      registerLifecycleListeners: () => () => {},
    });

    expect(subscribe).toHaveBeenCalledTimes(1);

    // Error 1 -> schedules reconnect in 1000ms
    currentHandlers!.onError?.(new Error('drop 1'));
    vi.advanceTimersByTime(999);
    expect(subscribe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(subscribe).toHaveBeenCalledTimes(2);

    // Error 2 (without onOpen) -> schedules reconnect in 2000ms
    currentHandlers!.onError?.(new Error('drop 2'));
    vi.advanceTimersByTime(1999);
    expect(subscribe).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(subscribe).toHaveBeenCalledTimes(3);

    // Error 3 -> 4000ms
    currentHandlers!.onError?.(new Error('drop 3'));
    vi.advanceTimersByTime(3999);
    expect(subscribe).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1);
    expect(subscribe).toHaveBeenCalledTimes(4);

    // Successful open resets backoff back to 1000ms
    currentHandlers!.onOpen?.();
    currentHandlers!.onEnd?.();
    vi.advanceTimersByTime(1000);
    expect(subscribe).toHaveBeenCalledTimes(5);

    stop();
  });
});
