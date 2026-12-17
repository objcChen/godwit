import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  Check,
  CheckCheck,
  CheckSquare,
  Clock,
  FolderInput,
  Mail,
  MailOpen,
  Menu,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeDate, parseSenderName } from '../lib/format';
import { rpc } from '../lib/rpc';
import { useApp } from '../state/AppContext';
import { SenderAvatar } from './SenderAvatar';
import type { Locale } from '../lib/i18n';
import type { ThreadSummary } from '../types/godwit';

interface ThreadRowProps {
  thread: ThreadSummary;
  selected: boolean;
  selectionMode: boolean;
  isJunkFolder: boolean;
  locale: Locale;
  starLabel: string;
  unstarLabel: string;
  onSelect: (threadId: number, e?: React.MouseEvent) => void;
  onOpen: (threadId: number) => void;
  onToggleStar: (th: ThreadSummary, e: React.MouseEvent) => void;
}

const ThreadRow = React.memo<ThreadRowProps>(
  ({
    thread: th,
    selected,
    selectionMode,
    isJunkFolder,
    locale,
    starLabel,
    unstarLabel,
    onSelect,
    onOpen,
    onToggleStar,
  }) => {
    const sender = parseSenderName(th.From);
    const unread = th.Unread > 0;
    const securityStatus = th.Security?.Status;

    return (
      <div
        onClick={() => (selectionMode ? onSelect(th.ID) : onOpen(th.ID))}
        className={`mail-row-cv flex cursor-pointer items-start gap-3 px-4 py-3.5 transition ${
          selected ? 'bg-brand/10' : 'hover:bg-muted/50 active:bg-muted'
        }`}
      >
        {/* Avatar / Multi-select checkbox (mirrors macOS kit.AvatarImage) */}
        <button
          type="button"
          onClick={(e) => onSelect(th.ID, e)}
          className="mt-0.5 shrink-0 rounded-xl transition active:scale-95"
          aria-label={selected ? 'Deselect thread' : 'Select thread'}
        >
          {selected ? (
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">
              <Check className="w-5 h-5" />
            </span>
          ) : (
            <SenderAvatar
              name={sender.name}
              addr={th.From}
              skipRemote={isJunkFolder || securityStatus === 'danger'}
              sizeClass="h-10 w-10 text-sm"
            />
          )}
        </button>

        {/* Content */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
              <span
                className={`truncate text-sm ${unread ? 'font-bold text-foreground' : 'font-medium text-foreground/90'}`}
              >
                {sender.name}
              </span>
              {th.Count > 1 && (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {th.Count}
                </span>
              )}
              {securityStatus === 'verified' && (
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
              )}
              {(securityStatus === 'warning' || securityStatus === 'danger') && (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-500" />
              )}
            </div>
            <span className={`shrink-0 text-xs ${unread ? 'font-semibold text-brand' : 'text-muted-foreground'}`}>
              {formatRelativeDate(th.LastDate, locale)}
            </span>
          </div>

          <div className={`mt-0.5 truncate text-sm ${unread ? 'font-semibold text-foreground' : 'text-foreground/85'}`}>
            {th.Subject || '(No Subject)'}
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2">
            <p className="line-clamp-1 text-xs text-muted-foreground">{th.Snippet}</p>
            <div className="flex shrink-0 items-center gap-1.5">
              {th.HasAttachments && <Paperclip className="w-3.5 h-3.5 text-muted-foreground" />}
              <button
                type="button"
                onClick={(e) => onToggleStar(th, e)}
                className="p-0.5 text-muted-foreground hover:text-amber-500"
                aria-label={th.Flagged > 0 ? unstarLabel : starLabel}
              >
                <Star className={`w-4 h-4 ${th.Flagged > 0 ? 'fill-amber-400 text-amber-400' : ''}`} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  },
);
ThreadRow.displayName = 'ThreadRow';

export const MailList: React.FC = () => {
  const {
    mailbox,
    threads,
    nextCursor,
    drafts,
    outbox,
    foldersByAccount,
    labels,
    loadingThreads,
    syncing,
    refreshThreads,
    refreshMetadata,
    triggerSync,
    setDrawerOpen,
    openThread,
    openCompose,
    locale,
    t,
    showToast,
  } = useApp();

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [showMoveSheet, setShowMoveSheet] = useState(false);
  const [showLabelSheet, setShowLabelSheet] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [pulling, setPulling] = useState(false);

  const listScrollRef = useRef<HTMLDivElement>(null);
  const pullDistanceRef = useRef(0);
  const pullGestureRef = useRef({
    startX: 0,
    startY: 0,
    active: false,
    locked: false,
    startedAtBottom: false,
    pullUpDist: 0,
  });
  const lastScrollTopRef = useRef(0);
  const lastRequestedCursorRef = useRef('');
  const lastLoadDoneAtRef = useRef(0);
  const wasLoadingRef = useRef(false);

  const PULL_THRESHOLD = 54;
  const PULL_MAX = 88;

  // Reset pagination tracking whenever the active mailbox changes.
  useEffect(() => {
    lastScrollTopRef.current = 0;
    lastRequestedCursorRef.current = '';
    lastLoadDoneAtRef.current = 0;
  }, [mailbox]);

  // Track completion timestamp of each load so scroll inertia cannot chain-load multiple pages.
  useEffect(() => {
    if (wasLoadingRef.current && !loadingThreads) {
      lastLoadDoneAtRef.current = Date.now();
    }
    wasLoadingRef.current = loadingThreads;
  }, [loadingThreads]);

  const requestNextPage = useCallback(() => {
    if (mailbox.kind === 'drafts' || mailbox.kind === 'outbox') return;
    if (!nextCursor || loadingThreads) return;
    if (lastRequestedCursorRef.current === nextCursor) return;
    const now = Date.now();
    if (now - lastLoadDoneAtRef.current < 650) return;
    lastRequestedCursorRef.current = nextCursor;
    lastLoadDoneAtRef.current = now;
    void refreshThreads(true);
  }, [mailbox.kind, nextCursor, loadingThreads, refreshThreads]);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (selectedIds.size > 0 || e.touches.length !== 1) return;
      const el = listScrollRef.current;
      const scrollTop = el?.scrollTop ?? 0;
      const remaining = el ? el.scrollHeight - el.scrollTop - el.clientHeight : 999;
      const atTop = scrollTop <= 0 && !syncing;
      const atBottom = remaining <= 24;
      if (!atTop && !atBottom) return;
      const touch = e.touches[0];
      pullGestureRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        active: true,
        locked: false,
        startedAtBottom: atBottom,
        pullUpDist: 0,
      };
    },
    [selectedIds.size, syncing],
  );

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const g = pullGestureRef.current;
    if (!g.active || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;

    // Pull-up at bottom (handles short filtered lists or deliberate pull-up after cooldown)
    if (dy < 0 && g.startedAtBottom && !g.locked) {
      if (Math.abs(dy) > Math.abs(dx) * 1.2) {
        g.pullUpDist = Math.max(g.pullUpDist, -dy);
      }
      return;
    }

    if ((listScrollRef.current?.scrollTop ?? 0) > 0 || syncing) {
      if (g.locked) {
        g.locked = false;
        pullDistanceRef.current = 0;
        setPulling(false);
        setPullDistance(0);
      }
      if (!g.startedAtBottom) g.active = false;
      return;
    }

    if (!g.locked) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (dy <= 0 || Math.abs(dx) > dy * 0.85) {
        g.active = false;
        return;
      }
      g.locked = true;
      setPulling(true);
    }
    const nextDist = Math.min(PULL_MAX, Math.max(0, Math.round(dy * 0.48)));
    pullDistanceRef.current = nextDist;
    setPullDistance(nextDist);
  }, [syncing]);

  const finishPullGesture = useCallback(() => {
    const g = pullGestureRef.current;
    if (!g.active) return;
    const shouldRefresh = g.locked && pullDistanceRef.current >= PULL_THRESHOLD && !syncing;
    const shouldPullUpLoad = !g.locked && g.startedAtBottom && g.pullUpDist >= 32;
    g.active = false;
    g.locked = false;
    g.startedAtBottom = false;
    g.pullUpDist = 0;
    pullDistanceRef.current = 0;
    setPulling(false);
    setPullDistance(0);
    if (shouldRefresh) {
      void triggerSync();
    } else if (shouldPullUpLoad) {
      requestNextPage();
    }
  }, [syncing, triggerSync, requestNextPage]);

  const handleListScroll = useCallback(() => {
    const el = listScrollRef.current;
    if (!el) return;
    const prevTop = lastScrollTopRef.current;
    const currTop = el.scrollTop;
    lastScrollTopRef.current = currTop;

    // Only trigger next page on deliberate downward scroll near the bottom (single page at a time).
    if (currTop <= prevTop || currTop < 24) return;
    const remaining = el.scrollHeight - currTop - el.clientHeight;
    if (remaining <= 72) {
      requestNextPage();
    }
  }, [requestNextPage]);

  const selectionMode = selectedIds.size > 0;

  const headerTitle = useMemo(() => {
    if (mailbox.kind === 'unified') return t(mailbox.titleKey);
    if (mailbox.kind === 'drafts') return t('drafts');
    if (mailbox.kind === 'outbox') return t('outbox');
    return mailbox.title;
  }, [mailbox, t]);

  const visibleThreads = useMemo(() => {
    if (!unreadOnly) return threads;
    return threads.filter((th) => th.Unread > 0);
  }, [threads, unreadOnly]);

  const toggleSelect = useCallback((threadId: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  }, []);

  const getMessageIdsForThreads = async (threadIds: number[]): Promise<number[]> => {
    const lists = await Promise.all(
      threadIds.map(async (tid) => {
        const th = await rpc.getThread(tid);
        return (th.Messages ?? []).map((m) => m.ID);
      }),
    );
    return lists.flat();
  };

  const handleToggleStar = useCallback(
    async (th: ThreadSummary, e: React.MouseEvent) => {
      e.stopPropagation();
      try {
        const full = await rpc.getThread(th.ID);
        const latestId = full.Messages?.[full.Messages.length - 1]?.ID;
        if (!latestId) return;
        if (th.Flagged > 0) {
          await rpc.setFlags([latestId], [], ['\\Flagged']);
        } else {
          await rpc.setFlags([latestId], ['\\Flagged'], []);
        }
        await refreshThreads(false);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [refreshThreads, showToast],
  );

  const handleOpenThread = useCallback(
    (threadId: number) => {
      openThread(threadId);
    },
    [openThread],
  );

  const handleStarClick = useCallback(
    (th: ThreadSummary, e: React.MouseEvent) => {
      void handleToggleStar(th, e);
    },
    [handleToggleStar],
  );

  const handleBulkArchive = async () => {
    const ids = Array.from(selectedIds);
    try {
      await rpc.archiveThreads(ids);
      setSelectedIds(new Set());
      showToast(t('archivedMsg'), 'success');
      await refreshThreads(false);
      await refreshMetadata();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    try {
      const msgIds = await getMessageIdsForThreads(ids);
      if (msgIds.length) await rpc.deleteMessages(msgIds);
      setSelectedIds(new Set());
      showToast(t('movedToTrash'), 'success');
      await refreshThreads(false);
      await refreshMetadata();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleBulkRead = async (markRead: boolean) => {
    const ids = Array.from(selectedIds);
    try {
      const msgIds = await getMessageIdsForThreads(ids);
      if (msgIds.length) {
        await rpc.setFlags(msgIds, markRead ? ['\\Seen'] : [], markRead ? [] : ['\\Seen']);
      }
      setSelectedIds(new Set());
      await refreshThreads(false);
      await refreshMetadata();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleBulkMove = async (folderId: number) => {
    const ids = Array.from(selectedIds);
    try {
      const msgIds = await getMessageIdsForThreads(ids);
      if (msgIds.length) await rpc.moveMessages(msgIds, folderId);
      setSelectedIds(new Set());
      setShowMoveSheet(false);
      await refreshThreads(false);
      await refreshMetadata();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleBulkLabel = async (labelId: number) => {
    const ids = Array.from(selectedIds);
    try {
      const msgIds = await getMessageIdsForThreads(ids);
      if (msgIds.length) await rpc.setLabel(msgIds, labelId, true);
      setSelectedIds(new Set());
      setShowLabelSheet(false);
      await refreshThreads(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      if (mailbox.kind === 'unified') {
        await rpc.markAllAsRead({ Unified: mailbox.unified });
      } else if (mailbox.kind === 'folder') {
        await rpc.markAllAsRead({ FolderID: mailbox.folderId });
      } else if (mailbox.kind === 'label') {
        await rpc.markAllAsRead({ LabelID: mailbox.labelId });
      }
      await refreshThreads(false);
      await refreshMetadata();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const allFolders = useMemo(() => Object.values(foldersByAccount).flat(), [foldersByAccount]);
  const starLabel = t('star');
  const unstarLabel = t('unstar');

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Top App Bar */}
      {selectionMode ? (
        <header className="glass-bar sticky top-0 z-20 flex items-center justify-between border-b border-border px-3 py-2.5 pt-safe">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-lg p-2 hover:bg-muted"
              aria-label={t('cancel')}
            >
              <X className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold">{t('selectedCount', { n: selectedIds.size })}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleBulkArchive}
              className="rounded-lg p-2 hover:bg-muted"
              aria-label={t('archive')}
              title={t('archive')}
            >
              <Archive className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              className="rounded-lg p-2 text-destructive hover:bg-muted"
              aria-label={t('delete')}
              title={t('delete')}
            >
              <Trash2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => handleBulkRead(true)}
              className="rounded-lg p-2 hover:bg-muted"
              aria-label={t('markRead')}
              title={t('markRead')}
            >
              <MailOpen className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => handleBulkRead(false)}
              className="rounded-lg p-2 hover:bg-muted"
              aria-label={t('markUnread')}
              title={t('markUnread')}
            >
              <Mail className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowLabelSheet(true)}
              className="rounded-lg p-2 hover:bg-muted"
              aria-label={t('applyLabel')}
              title={t('applyLabel')}
            >
              <Tag className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowMoveSheet(true)}
              className="rounded-lg p-2 hover:bg-muted"
              aria-label={t('move')}
              title={t('move')}
            >
              <FolderInput className="w-5 h-5" />
            </button>
          </div>
        </header>
      ) : (
        <header className="glass-bar sticky top-0 z-20 border-b border-border pt-safe">
          <div className="flex items-center justify-between px-3 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="rounded-xl p-2 hover:bg-muted"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <h1 className="truncate text-lg font-semibold">{headerTitle}</h1>
            </div>
            <div className="flex items-center gap-1">
              {mailbox.kind !== 'drafts' && mailbox.kind !== 'outbox' && (
                <>
                  <button
                    type="button"
                    onClick={() => setUnreadOnly((v) => !v)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                      unreadOnly ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {unreadOnly ? t('unreadOnly') : t('allMail')}
                  </button>
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="rounded-xl p-2 text-muted-foreground hover:bg-muted"
                    title={t('markAllRead')}
                    aria-label={t('markAllRead')}
                  >
                    <CheckCheck className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          </div>
        </header>
      )}

      {/* List Body (supports pull-to-refresh at top and auto-load at bottom) */}
      <div
        ref={listScrollRef}
        onScroll={handleListScroll}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={finishPullGesture}
        onTouchCancel={finishPullGesture}
        style={{ overscrollBehaviorY: 'contain' }}
        className="flex-1 overflow-y-auto pb-20"
      >
        {/* Pull-to-refresh indicator */}
        <div
          aria-live="polite"
          className="flex items-center justify-center overflow-hidden text-xs text-muted-foreground select-none"
          style={{
            height: `${syncing ? 44 : pullDistance}px`,
            opacity: syncing ? 1 : Math.min(1, pullDistance / (PULL_THRESHOLD * 0.75)),
            transition: pulling ? 'none' : 'height 180ms ease-out, opacity 180ms ease-out',
          }}
        >
          {(syncing || pullDistance > 4) && (
            <div className="flex items-center gap-1.5">
              {syncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand" />
              ) : (
                <ArrowDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    pullDistance >= PULL_THRESHOLD ? 'rotate-180 text-brand' : ''
                  }`}
                />
              )}
              <span className={pullDistance >= PULL_THRESHOLD || syncing ? 'font-medium text-brand' : ''}>
                {syncing
                  ? t('syncing')
                  : pullDistance >= PULL_THRESHOLD
                    ? t('releaseToRefresh')
                    : t('pullToRefresh')}
              </span>
            </div>
          )}
        </div>

        <div className="divide-y divide-border">
        {/* Drafts view */}
        {mailbox.kind === 'drafts' && (
          drafts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground">
              <Mail className="w-10 h-10 mb-3 opacity-35" />
              <p className="text-sm">{t('noData')}</p>
            </div>
          ) : (
            drafts.map((d) => (
              <div
                key={d.ID}
                onClick={() => openCompose({ draft: d })}
                className="flex cursor-pointer items-start justify-between gap-3 px-4 py-3.5 hover:bg-muted/60 active:bg-muted"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      {t('folderDrafts')}
                    </span>
                    <span className="truncate text-sm font-medium">{d.To?.join(', ') || '(No recipients)'}</span>
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold">{d.Subject || '(No Subject)'}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{formatRelativeDate(d.UpdatedAt, locale)}</div>
                </div>
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await rpc.deleteDraft(d.ID);
                    await refreshMetadata();
                  }}
                  className="rounded-lg p-2 text-muted-foreground hover:text-destructive"
                  aria-label={t('delete')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )
        )}

        {/* Outbox view */}
        {mailbox.kind === 'outbox' && (
          outbox.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground">
              <Clock className="w-10 h-10 mb-3 opacity-35" />
              <p className="text-sm">{t('noData')}</p>
            </div>
          ) : (
            outbox.map((item) => (
              <div key={item.ID} className="flex items-start justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                      {item.State}
                    </span>
                    <span className="truncate text-sm font-medium">{item.To?.join(', ')}</span>
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold">{item.Subject}</div>
                  {item.SendAt && (
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {t('sendLater')}: {new Date(item.SendAt).toLocaleString()}
                    </div>
                  )}
                  {item.LastError && (
                    <div className="mt-1 text-xs text-destructive">{item.LastError}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await rpc.cancelOutbox(item.ID);
                    await refreshMetadata();
                  }}
                  className="rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted"
                >
                  {t('cancel')}
                </button>
              </div>
            ))
          )
        )}

        {/* Threads view */}
        {mailbox.kind !== 'drafts' && mailbox.kind !== 'outbox' && (
          <>
            {loadingThreads && visibleThreads.length === 0 && (
              <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                {t('loading')}
              </div>
            )}

            {!loadingThreads && visibleThreads.length === 0 && (
              <div className="flex flex-col items-center justify-center py-20 text-center text-muted-foreground">
                <Mail className="w-10 h-10 mb-3 opacity-35" />
                <p className="text-sm">{t('emptyInbox')}</p>
              </div>
            )}

            {visibleThreads.map((th) => (
              <ThreadRow
                key={th.ID}
                thread={th}
                selected={selectedIds.has(th.ID)}
                selectionMode={selectionMode}
                isJunkFolder={mailbox.kind === 'folder' && mailbox.role === 'junk'}
                locale={locale}
                starLabel={starLabel}
                unstarLabel={unstarLabel}
                onSelect={toggleSelect}
                onOpen={handleOpenThread}
                onToggleStar={handleStarClick}
              />
            ))}

            {nextCursor ? (
              <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                {loadingThreads && <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand" />}
                <span>{loadingThreads ? t('loading') : t('pullUpToLoadMore')}</span>
              </div>
            ) : (
              !loadingThreads &&
              visibleThreads.length > 0 && (
                <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground/75">
                  <span className="h-px w-8 bg-border" />
                  <span>{t('noMoreMessages')}</span>
                  <span className="h-px w-8 bg-border" />
                </div>
              )
            )}
          </>
        )}
        </div>
      </div>

      {/* Move Folder Sheet */}
      {showMoveSheet && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setShowMoveSheet(false)}>
          <div
            className="w-full max-h-[70vh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">{t('moveToFolder')}</h2>
              <button type="button" onClick={() => setShowMoveSheet(false)} className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1">
              {allFolders.map((f) => (
                <button
                  key={f.ID}
                  type="button"
                  onClick={() => void handleBulkMove(f.ID)}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm hover:bg-muted"
                >
                  <span>{f.Name}</span>
                  <span className="text-xs text-muted-foreground">{f.Role}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Label Sheet */}
      {showLabelSheet && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setShowLabelSheet(false)}>
          <div
            className="w-full max-h-[70vh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">{t('manageLabels')}</h2>
              <button type="button" onClick={() => setShowLabelSheet(false)} className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1">
              {labels.map((lbl) => (
                <button
                  key={lbl.ID}
                  type="button"
                  onClick={() => void handleBulkLabel(lbl.ID)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm hover:bg-muted"
                >
                  <CheckSquare className="w-4 h-4" style={{ color: lbl.Color || '#3b82f6' }} />
                  <span>{lbl.Name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
