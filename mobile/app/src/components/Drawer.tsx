import React, { useState } from 'react';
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
import { useApp, type ActiveMailbox } from '../state/AppContext';
import type { Folder } from '../types/godwit';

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

  const [expandedAccounts, setExpandedAccounts] = useState<Record<number, boolean>>({});

  if (!drawerOpen) return null;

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

  const toggleAccount = (id: number) => {
    setExpandedAccounts((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Mailbox navigation">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity"
        onClick={() => setDrawerOpen(false)}
      />
      <aside className="relative z-10 flex h-full w-[82vw] max-w-[320px] flex-col bg-card text-card-foreground shadow-2xl pt-safe pb-safe">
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
          {/* Unified shortcuts */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => selectMailbox({ kind: 'unified', unified: 'inbox', titleKey: 'unifiedInbox' })}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                isSelected({ kind: 'unified', unified: 'inbox', titleKey: 'unifiedInbox' })
                  ? 'bg-brand/12 text-brand'
                  : 'hover:bg-muted'
              }`}
            >
              <span className="flex items-center gap-3">
                <Inbox className="w-4 h-4" />
                {t('unifiedInbox')}
              </span>
              {totalInboxUnread > 0 && (
                <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-brand-foreground">
                  {totalInboxUnread}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectMailbox({ kind: 'unified', unified: 'starred', titleKey: 'starred' })}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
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
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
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
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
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

          {/* Per-Account Folders */}
          <div className="space-y-2">
            <div className="px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('accountsSection')}
            </div>
            {accounts.map((acc) => {
              const isOpen = expandedAccounts[acc.ID] ?? true;
              const accFolders = foldersByAccount[acc.ID] ?? [];
              return (
                <div key={acc.ID} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleAccount(acc.ID)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate text-xs font-semibold">{acc.Alias || acc.Name || acc.Email}</span>
                    </span>
                    <span className="truncate max-w-[120px] text-[11px] text-muted-foreground">{acc.Email}</span>
                  </button>
                  {isOpen && (
                    <div className="pl-3 space-y-0.5">
                      {accFolders.map((f) => {
                        const target: ActiveMailbox = {
                          kind: 'folder',
                          folderId: f.ID,
                          accountId: acc.ID,
                          title: `${acc.Alias || acc.Name || acc.Email} · ${folderDisplayName(f)}`,
                          role: f.Role,
                        };
                        return (
                          <button
                            key={f.ID}
                            type="button"
                            onClick={() => selectMailbox(target)}
                            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm transition ${
                              isSelected(target) ? 'bg-brand/12 font-medium text-brand' : 'hover:bg-muted'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 truncate">
                              {folderIcon(f.Role)}
                              <span className="truncate">{folderDisplayName(f)}</span>
                            </span>
                            {f.Unread > 0 && (
                              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-foreground">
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
