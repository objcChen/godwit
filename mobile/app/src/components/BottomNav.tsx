import React from 'react';
import { Mail, Pencil, Search, Settings, Sparkles } from 'lucide-react';
import { useApp, type NavTab } from '../state/AppContext';

export const BottomNav: React.FC = () => {
  const { activeTab, setActiveTab, openCompose, accounts, foldersByAccount, activeThreadId, openThread, t } = useApp();

  const totalInboxUnread = Object.values(foldersByAccount)
    .flat()
    .filter((f) => f.Role === 'inbox')
    .reduce((sum, f) => sum + (f.Unread || 0), 0);

  const items: Array<{ id: NavTab; label: string; icon: (active: boolean) => React.ReactNode; badge?: number }> = [
    {
      id: 'mail',
      label: t('tabMail'),
      icon: (active) => <Mail className={`w-[18px] h-[18px] ${active ? 'stroke-[2.25]' : 'stroke-[1.85]'}`} />,
      badge: totalInboxUnread > 0 ? totalInboxUnread : undefined,
    },
    {
      id: 'search',
      label: t('tabSearch'),
      icon: (active) => <Search className={`w-[18px] h-[18px] ${active ? 'stroke-[2.25]' : 'stroke-[1.85]'}`} />,
    },
    {
      id: 'wit',
      label: t('tabWit'),
      icon: (active) => <Sparkles className={`w-[18px] h-[18px] ${active ? 'stroke-[2.25]' : 'stroke-[1.85]'}`} />,
    },
    {
      id: 'settings',
      label: t('tabSettings'),
      icon: (active) => <Settings className={`w-[18px] h-[18px] ${active ? 'stroke-[2.25]' : 'stroke-[1.85]'}`} />,
    },
  ];

  const showFab = activeTab === 'mail' && !activeThreadId;

  return (
    <>
      {showFab && (
        <button
          type="button"
          onClick={() => openCompose({ accountId: accounts[0]?.ID ?? 1, mode: 'new' })}
          className="fixed right-4 z-30 flex h-11 items-center gap-1.5 rounded-full bg-brand px-4 text-brand-foreground shadow-lg shadow-brand/30 active:scale-95 transition"
          style={{ bottom: 'calc(60px + var(--safe-bottom, 0px))' }}
          aria-label={t('compose')}
        >
          <Pencil className="w-4 h-4" />
          <span className="text-[13px] font-semibold">{t('compose')}</span>
        </button>
      )}

      <nav
        className="glass-bar shrink-0 border-t border-border/80 pb-safe select-none"
        aria-label="Primary navigation"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 px-2 py-1">
          {items.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'mail' && activeThreadId) {
                    openThread(null);
                  }
                  setActiveTab(item.id);
                }}
                className={`group flex flex-col items-center justify-center gap-0.5 rounded-lg py-0.5 transition active:scale-95 ${
                  active ? 'text-brand' : 'text-muted-foreground hover:text-foreground'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <span
                  className={`relative flex h-6 w-11 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-brand/14 text-brand' : 'group-hover:bg-muted/70'
                  }`}
                >
                  {item.icon(active)}
                  {item.badge !== undefined && (
                    <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold leading-none text-white">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none ${active ? 'font-semibold' : 'font-medium'}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
