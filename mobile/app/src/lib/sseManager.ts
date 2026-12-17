import type { GodwitEvent } from '../types/godwit';
import type { StreamHandlers } from './rpc';

export interface RefreshScope {
  threads: boolean;
  folders: boolean;
  metadata: boolean;
}

export interface SseManagerOptions {
  subscribe: (handlers: StreamHandlers<GodwitEvent>) => () => void;
  onRefresh: (scope: RefreshScope) => void;
  onResumeFromHidden?: (hiddenMs: number) => void;
  isHidden?: () => boolean;
  isOnline?: () => boolean;
  debounceMs?: number;
  maxWaitMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  registerLifecycleListeners?: (
    onVisibilityChange: () => void,
    onOnlineChange: () => void,
  ) => () => void;
}

const THREAD_AND_FOLDER_EVENTS = new Set([
  'message.received',
  'flags.changed',
  'folder.updated',
]);

const FULL_METADATA_EVENTS = new Set([
  'accounts.changed',
  'labels.changed',
  'views.changed',
  'drafts.changed',
  'outbox.changed',
]);

/**
 * Manages a resilient, battery-friendly SSE subscription for mobile WebViews:
 * - Pauses immediately when the app goes to background (`document.visibilityState === 'hidden'`)
 *   or loses connectivity (`navigator.onLine === false`).
 * - Resumes cleanly when returning to foreground/online.
 * - Uses exponential backoff on errors/unexpected closes (never tight-loops).
 * - Coalesces bursts of mail events with debounce + maxWait into a single minimal refresh.
 */
export function createSseLifecycleManager(opts: SseManagerOptions): () => void {
  const debounceMs = opts.debounceMs ?? 350;
  const maxWaitMs = opts.maxWaitMs ?? 1200;
  const initialBackoffMs = opts.initialBackoffMs ?? 1000;
  const maxBackoffMs = opts.maxBackoffMs ?? 30000;

  const isHidden =
    opts.isHidden ??
    (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const isOnline =
    opts.isOnline ??
    (() => typeof navigator === 'undefined' || navigator.onLine !== false);

  let disposed = false;
  let stopStream: (() => void) | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = initialBackoffMs;
  let hiddenSince: number | null = isHidden() ? Date.now() : null;

  // Coalesced refresh state
  let pending: RefreshScope = { threads: false, folders: false, metadata: false };
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearRefreshTimers = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (maxWaitTimer !== null) {
      clearTimeout(maxWaitTimer);
      maxWaitTimer = null;
    }
  };

  const flushRefresh = () => {
    clearRefreshTimers();
    if (disposed || isHidden()) {
      return;
    }
    if (!pending.threads && !pending.folders && !pending.metadata) {
      return;
    }
    const scope: RefreshScope = { ...pending };
    pending = { threads: false, folders: false, metadata: false };
    opts.onRefresh(scope);
  };

  const scheduleRefresh = (next: Partial<RefreshScope>) => {
    if (disposed) return;
    if (next.threads) pending.threads = true;
    if (next.folders) pending.folders = true;
    if (next.metadata) pending.metadata = true;

    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(flushRefresh, debounceMs);

    if (maxWaitTimer === null) {
      maxWaitTimer = setTimeout(flushRefresh, maxWaitMs);
    }
  };

  const disconnect = () => {
    clearReconnectTimer();
    if (stopStream) {
      const stop = stopStream;
      stopStream = null;
      stop();
    }
  };

  const scheduleReconnect = () => {
    if (disposed || isHidden() || !isOnline()) {
      return;
    }
    if (reconnectTimer !== null) {
      return;
    }
    const delay = backoffMs;
    backoffMs = Math.min(backoffMs * 2, maxBackoffMs);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const connect = () => {
    if (disposed || stopStream !== null || isHidden() || !isOnline()) {
      return;
    }
    clearReconnectTimer();

    let currentCancel: (() => void) | null = null;
    const isCurrent = () => !disposed && stopStream === currentCancel;

    currentCancel = opts.subscribe({
      onOpen: () => {
        if (!isCurrent()) return;
        backoffMs = initialBackoffMs;
      },
      onMessage: (ev) => {
        if (!isCurrent()) return;
        if (FULL_METADATA_EVENTS.has(ev.Type)) {
          scheduleRefresh({ metadata: true, threads: true });
        } else if (THREAD_AND_FOLDER_EVENTS.has(ev.Type)) {
          scheduleRefresh({ threads: true, folders: true });
        }
      },
      onError: () => {
        if (!isCurrent()) return;
        stopStream = null;
        scheduleReconnect();
      },
      onEnd: () => {
        if (!isCurrent()) return;
        stopStream = null;
        scheduleReconnect();
      },
    });
    stopStream = currentCancel;
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isHidden()) {
      hiddenSince = Date.now();
      clearRefreshTimers();
      disconnect();
    } else {
      const hiddenMs = hiddenSince !== null ? Date.now() - hiddenSince : 0;
      hiddenSince = null;
      backoffMs = initialBackoffMs;
      if (hiddenMs >= 1500) {
        opts.onResumeFromHidden?.(hiddenMs);
      } else if (pending.threads || pending.folders || pending.metadata) {
        flushRefresh();
      }
      connect();
    }
  };

  const handleOnlineChange = () => {
    if (disposed) return;
    if (!isOnline()) {
      disconnect();
    } else {
      backoffMs = initialBackoffMs;
      connect();
    }
  };

  const unregister =
    opts.registerLifecycleListeners?.(handleVisibilityChange, handleOnlineChange) ??
    (() => {
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('online', handleOnlineChange);
        window.addEventListener('offline', handleOnlineChange);
      }
      return () => {
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('online', handleOnlineChange);
          window.removeEventListener('offline', handleOnlineChange);
        }
      };
    })();

  connect();

  return () => {
    disposed = true;
    clearRefreshTimers();
    disconnect();
    unregister();
  };
}
