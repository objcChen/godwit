import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Clock,
  FileEdit,
  Folder as FolderIcon,
  Inbox,
  Layers,
  Send,
  Settings,
  ShieldAlert,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { avatarColor, getInitials } from '../lib/format';
import { useSwipeBack } from '../lib/useSwipeBack';
import { useApp, type ActiveMailbox } from '../state/AppContext';
import type { Account, Folder } from '../types/godwit';

const GodwitMark: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="currentColor" viewBox="0 0 512 512" className={className} aria-hidden="true">
    <path d="M46.6 145.4c-2.7 1.9-.4 14.8 5 27.6q8.7 20.8 24.2 38.5l4 4.6a243 243 0 0 0 25.3 24.7c9.6 8.6 24.7 18.8 49.4 33.5 18.1 10.7 26.5 17.5 30.9 24.9 4.7 7.8.4 12.8-11 12.8-9.8 0-25 4.2-39.1 10.7a263 263 0 0 0-20.7 11c-5 2.7-4.3 3.7 2.5 4.2 11.4.8 38.3 3.1 42.7 3.7l4.6.5 6.6.8 8.1 1a822 822 0 0 1 32 4.7c5.4 1.7 19.8 2.5 29.6 1.7a111 111 0 0 0 70.2-36.9c3.2-3.8 4-5 7.9-10.8 14.2-21.2 25.8-28.7 47-30.5l5.8-.6 5.9-.7 5.9-.6 5-.5 5.2-.5 3.5-.5 3.5-.4c1-.1 2.5-.2 3.2-.4l3.9-.5 4.2-.5 4.8-.6a233 233 0 0 0 16.3-2.5l5.8-1 7.2-1.5c5.1-1 7.3-1.6 12.4-2.9l5.9-1.5c6.2-1.5 20.3-6.9 21.6-8.3q2.1-2.4-3.7-.6l-3.6 1.1-5 1.5a284 284 0 0 1-34.9 8.2c-8.2 1.2-14.6 2.2-16.8 2.4l-8.7 1c-4.6.6-12.2.9-24.6.9-24 0-28.6-.8-34.8-6a23 23 0 0 0-26-2.7c-5.3 2.6-8.7 5.7-17.5 16a99 99 0 0 1-16.2 15.6 36 36 0 0 1-44.5-2.5l-2.7-2.3a73 73 0 0 1-7.7-9c-2.1-3.2-5.9-9.2-7.4-11.8-17.7-31.8-31.7-44.9-60.6-57a282 282 0 0 0-27.7-9.1l-5.4-1.5-9.6-2.9-5-1.5c-7-2.1-14.8-4.7-21.4-7.2a150 150 0 0 1-48-30.1c-6.5-6.3-6.5-6.3-7.7-5.5z" />
  </svg>
);

function folderIcon(role: string) {
  switch (role) {
    case 'inbox':
      return <Inbox className="w-4 h-4 shrink-0" />;
    case 'sent':
      return <Send className="w-4 h-4 shrink-0" />;
    case 'drafts':
      return <FileEdit className="w-4 h-4 shrink-0" />;
    case 'archive':
      return <Archive className="w-4 h-4 shrink-0" />;
    case 'trash':
      return <Trash2 className="w-4 h-4 shrink-0" />;
    case 'junk':
      return <ShieldAlert className="w-4 h-4 shrink-0" />;
    default:
      return <FolderIcon className="w-4 h-4 shrink-0" />;
  }
}

export const Drawer: React.FC = () => {
  const {
    drawerOpen,
    setDrawerOpen,
    activeTab,
    activeThreadId,
    composeRequest,
    accounts,
    foldersByAccount,
    labels,
    savedViews,
    drafts,
    outbox,
    mailbox,
    selectMailbox,
    setActiveTab,
    t,
  } = useApp();

  // Folders per account default collapsed so all email accounts are immediately visible right under Unified Inbox.
  const [expandedAccounts, setExpandedAccounts] = useState<Record<number, boolean>>({});
  const [openDragX, setOpenDragX] = useState(0);
  const [openDragging, setOpenDragging] = useState(false);

  const openGestureRef = useRef({
    active: false,
    locked: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
  });

  const drawerWidth =
    typeof window !== 'undefined' ? Math.min(330, Math.round(window.innerWidth * 0.84)) : 320;

  const canSwipeOpen = !drawerOpen && activeTab === 'mail' && !activeThreadId && !composeRequest;

  useEffect(() => {
    if (!canSwipeOpen) {
      openGestureRef.current.active = false;
      openGestureRef.current.locked = false;
      setOpenDragging(false);
      setOpenDragX(0);
      return;
    }

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [role="dialog"]')) return;
      const touch = e.touches[0];
      openGestureRef.current = {
        active: true,
        locked: false,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        lastX: 0,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = openGestureRef.current;
      if (!g.active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;
      if (!g.locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (dx <= 0 || Math.abs(dy) * 1.4 > dx) {
          g.active = false;
          return;
        }
        g.locked = true;
        setOpenDragging(true);
      }
      const clamped = Math.max(0, Math.min(drawerWidth, dx));
      g.lastX = clamped;
      setOpenDragX(clamped);
    };

    const finishOpenDrag = () => {
      const g = openGestureRef.current;
      if (!g.active) return;
      const wasLocked = g.locked;
      const dist = g.lastX;
      const elapsed = Math.max(1, Date.now() - g.startTime);
      const velocity = dist / elapsed;
      g.active = false;
      g.locked = false;
      setOpenDragging(false);
      setOpenDragX(0);
      if (wasLocked && (dist >= drawerWidth * 0.3 || (velocity > 0.35 && dist > 36))) {
        setDrawerOpen(true);
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', finishOpenDrag, { passive: true });
    window.addEventListener('touchcancel', finishOpenDrag, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', finishOpenDrag);
      window.removeEventListener('touchcancel', finishOpenDrag);
    };
  }, [canSwipeOpen, drawerWidth, setDrawerOpen]);

  const swipeClose = useSwipeBack({
    direction: 'left',
    onBack: () => setDrawerOpen(false),
    enabled: drawerOpen,
  });

  if (!drawerOpen && openDragX <= 0) return null;

  const isPeeking = !drawerOpen && openDragX > 0;
  const translateX = isPeeking
    ? openDragX - drawerWidth
    : swipeClose.offsetX < 0
      ? swipeClose.offsetX
      : 0;
  const isDragging = openDragging || swipeClose.dragging;
  const backdropOpacity = isPeeking
    ? Math.max(0, Math.min(1, openDragX / drawerWidth))
    : swipeClose.offsetX < 0
      ? Math.max(0, Math.min(1, 1 + swipeClose.offsetX / drawerWidth))
      : 1;

  const totalInboxUnread = Object.values(foldersByAccount)
    .flat()
    .filter((f) => f.Role === 'inbox')
    .reduce((sum, f) => sum + (f.Unread || 0), 0);

  const isSelected = (candidate: ActiveMailbox) => {
    if (mailbox.kind !== candidate.kind) return false;
    if (mailbox.kind === 'unified' && candidate.kind === 'unified') return mailbox.unified === candidate.unified;
    if (mailbox.kind === 'folder' && candidate.kind === 'folder') return mailbox.folderId === candidate.folderId;
    if (mailbox.kind === 'label' && candidate.kind === 'label') return mailbox.labelId === candidate.labelId;
    if (mailbox.kind === 'savedView' && candidate.kind === 'savedView') return mailbox.viewId === candidate.viewId;
    return true;
  };

  const folderDisplayName = (f: Folder) => {
    switch (f.Role) {
      case 'inbox':
        return t('folderInbox');
      case 'sent':
        return t('folderSent');
      case 'drafts':
        return t('folderDrafts');
      case 'archive':
        return t('folderArchive');
      case 'trash':
        return t('folderTrash');
      case 'junk':
        return t('folderJunk');
      default:
        return f.Name;
    }
  };

  const getInboxFolder = (acc: Account): Folder | undefined => {
    const list = foldersByAccount[acc.ID] ?? [];
    return list.find((f) => f.Role === 'inbox') ?? list[0];
  };

  const openAccountInbox = (acc: Account) => {
    const inbox = getInboxFolder(acc);
    if (!inbox) return;
    selectMailbox({
      kind: 'folder',
      folderId: inbox.ID,
      accountId: acc.ID,
      title: acc.Alias || acc.Email,
      role: inbox.Role,
    });
  };

  const toggleAccountFolders = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedAccounts((prev) => ({ ...prev, [id]: !(prev[id] ?? false) }));
  };

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Mailbox navigation">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        style={{
          opacity: backdropOpacity,
          transition: isDragging ? 'none' : 'opacity 180ms ease-out',
        }}
        onClick={() => setDrawerOpen(false)}
      />
      <aside
        {...swipeClose.bind}
        style={{
          transform: `translate3d(${translateX}px, 0, 0)`,
          transition: isDragging ? 'none' : 'transform 200ms ease-out',
        }}
        className="relative z-10 flex h-full w-[84vw] max-w-[330px] flex-col bg-card text-card-foreground shadow-2xl pt-safe pb-safe"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-brand-foreground shadow-sm">
              <GodwitMark className="w-5 h-5" />
            </div>
            <div>
              <div className="text-base font-semibold leading-tight">{t('appName')}</div>
              <div className="text-xs text-muted-foreground">{accounts.length} {t('accountsSection')}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
            aria-label={t('close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable sections */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
          {/* Unified Inbox + All Accounts directly below */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => selectMailbox({ kind: 'unified', unified: 'inbox', titleKey: 'unifiedInbox' })}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                isSelected({ kind: 'unified', unified: 'inbox', titleKey: 'unifiedInbox' })
                  ? 'bg-brand/12 text-brand'
                  : 'hover:bg-muted'
              }`}
            >
              <span className="flex items-center gap-3">
                <Inbox className="w-4 h-4 shrink-0" />
                {t('unifiedInbox')}
              </span>
              {totalInboxUnread > 0 && (
                <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-brand-foreground">
                  {totalInboxUnread}
                </span>
              )}
            </button>

            {/* All Accounts listed directly under Unified Inbox, clickable to view each account's mail */}
            {accounts.length > 0 && (
              <div className="pl-2 pt-0.5 space-y-0.5">
                {accounts.map((acc) => {
                  const inbox = getInboxFolder(acc);
                  const accFolders = foldersByAccount[acc.ID] ?? [];
                  const extraFolders = accFolders.filter((f) => !inbox || f.ID !== inbox.ID);
                  const isOpen = expandedAccounts[acc.ID] ?? false;
                  const inboxTarget: ActiveMailbox | null = inbox
                    ? {
                        kind: 'folder',
                        folderId: inbox.ID,
                        accountId: acc.ID,
                        title: acc.Alias || acc.Email,
                        role: inbox.Role,
                      }
                    : null;
                  const inboxActive = inboxTarget ? isSelected(inboxTarget) : false;

                  return (
                    <div key={acc.ID} className="space-y-0.5">
                      <div
                        className={`flex items-center gap-1 rounded-xl pr-1 transition ${
                          inboxActive ? 'bg-brand/12 text-brand' : 'hover:bg-muted'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openAccountInbox(acc)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
                        >
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white ${avatarColor(
                              acc.Email,
                            )}`}
                          >
                            {getInitials(acc.Alias || acc.Email)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-[13px] leading-tight ${inboxActive ? 'font-semibold' : 'font-medium'}`}>
                              {acc.Email}
                            </span>
                            {acc.Alias && (
                              <span className="block truncate text-[11px] leading-tight text-muted-foreground">
                                {acc.Alias}
                              </span>
                            )}
                          </span>
                        </button>

                        {inbox && inbox.Unread > 0 && (
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                              inboxActive
                                ? 'bg-brand text-brand-foreground'
                                : 'bg-muted text-foreground'
                            }`}
                          >
                            {inbox.Unread}
                          </span>
                        )}

                        {extraFolders.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => toggleAccountFolders(acc.ID, e)}
                            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted/80"
                            aria-label={`${acc.Email} folders`}
                          >
                            {isOpen ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {isOpen && extraFolders.length > 0 && (
                        <div className="pl-7 space-y-0.5 pb-1">
                          {extraFolders.map((f) => {
                            const target: ActiveMailbox = {
                              kind: 'folder',
                              folderId: f.ID,
                              accountId: acc.ID,
                              title: `${acc.Alias || acc.Email} · ${folderDisplayName(f)}`,
                              role: f.Role,
                            };
                            return (
                              <button
                                key={f.ID}
                                type="button"
                                onClick={() => selectMailbox(target)}
                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                                  isSelected(target) ? 'bg-brand/12 font-semibold text-brand' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                              >
                                <span className="flex items-center gap-2 truncate">
                                  {folderIcon(f.Role)}
                                  <span className="truncate">{folderDisplayName(f)}</span>
                                </span>
                                {f.Unread > 0 && (
                                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                                    {f.Unread}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-1.5 space-y-0.5 border-t border-border/60 mt-2">
              <button
                type="button"
                onClick={() => selectMailbox({ kind: 'unified', unified: 'starred', titleKey: 'starred' })}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition ${
                  isSelected({ kind: 'unified', unified: 'starred', titleKey: 'starred' })
                    ? 'bg-brand/12 text-brand'
                    : 'hover:bg-muted'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Star className="w-4 h-4" />
                  {t('starred')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => selectMailbox({ kind: 'drafts', accountId: 0 })}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition ${
                  isSelected({ kind: 'drafts', accountId: 0 }) ? 'bg-brand/12 text-brand' : 'hover:bg-muted'
                }`}
              >
                <span className="flex items-center gap-3">
                  <FileEdit className="w-4 h-4" />
                  {t('drafts')}
                </span>
                {drafts.length > 0 && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{drafts.length}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectMailbox({ kind: 'outbox', accountId: 0 })}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition ${
                  isSelected({ kind: 'outbox', accountId: 0 }) ? 'bg-brand/12 text-brand' : 'hover:bg-muted'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Clock className="w-4 h-4" />
                  {t('outbox')}
                </span>
                {outbox.length > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                    {outbox.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Saved Views */}
          {savedViews.length > 0 && (
            <div className="space-y-1">
              <div className="px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('viewsSection')}
              </div>
              {savedViews.map((v) => {
                const target: ActiveMailbox = { kind: 'savedView', viewId: v.ID, title: v.Name };
                return (
                  <button
                    key={v.ID}
                    type="button"
                    onClick={() => selectMailbox(target)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm transition ${
                      isSelected(target) ? 'bg-brand/12 font-medium text-brand' : 'hover:bg-muted'
                    }`}
                  >
                    <span className="flex items-center gap-3 truncate">
                      <Layers className="w-4 h-4 shrink-0 text-indigo-500" />
                      <span className="truncate">{v.Name}</span>
                    </span>
                    {v.Unread > 0 && (
                      <span className="text-xs font-medium text-muted-foreground">{v.Unread}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Labels */}
          {labels.length > 0 && (
            <div className="space-y-1">
              <div className="px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('labelsSection')}
              </div>
              {labels.map((lbl) => {
                const target: ActiveMailbox = { kind: 'label', labelId: lbl.ID, title: lbl.Name, color: lbl.Color };
                return (
                  <button
                    key={lbl.ID}
                    type="button"
                    onClick={() => selectMailbox(target)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm transition ${
                      isSelected(target) ? 'bg-brand/12 font-medium text-brand' : 'hover:bg-muted'
                    }`}
                  >
                    <span className="flex items-center gap-3 truncate">
                      <Tag className="w-3.5 h-3.5 shrink-0" style={{ color: lbl.Color || '#3b82f6' }} />
                      <span className="truncate">{lbl.Name}</span>
                    </span>
                    {lbl.Unread > 0 && (
                      <span className="text-xs font-medium text-muted-foreground">{lbl.Unread}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Settings Shortcut */}
        <div className="border-t border-border p-2.5">
          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              setActiveTab('settings');
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-muted"
          >
            <Settings className="w-4 h-4 text-muted-foreground" />
            {t('tabSettings')}
          </button>
        </div>
      </aside>
    </div>
  );
};
