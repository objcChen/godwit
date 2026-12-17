import React from 'react';
import { Mail, Pencil, Search, Settings, Sparkles } from 'lucide-react';
import { useApp, type NavTab } from '../state/AppContext';

export const BottomNav: React.FC = () => {
  const { activeTab, setActiveTab, openCompose, accounts, activeThreadId, openThread, t } = useApp();

  const items: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'mail', label: t('tabMail'), icon: <Mail className="w-5 h-5" /> },
    { id: 'search', label: t('tabSearch'), icon: <Search className="w-5 h-5" /> },
    { id: 'wit', label: t('tabWit'), icon: <Sparkles className="w-5 h-5" /> },
    { id: 'settings', label: t('tabSettings'), icon: <Settings className="w-5 h-5" /> },
  ];

  const showFab = activeTab === 'mail' && !activeThreadId;

  return (
    <>
      {showFab && (
        <button
          type="button"
          onClick={() => openCompose({ accountId: accounts[0]?.ID ?? 1, mode: 'new' })}
          className="fixed right-4 z-30 flex h-14 items-center gap-2 rounded-2xl bg-brand px-4 text-brand-foreground shadow-lg shadow-blue-600/25 active:scale-95 transition"
          style={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }}
          aria-label={t('compose')}
        >
          <Pencil className="w-5 h-5" />
          <span className="text-sm font-semibold">{t('compose')}</span>
        </button>
      )}

      <nav
        className="glass-bar shrink-0 border-t border-border pb-safe"
        aria-label="Primary navigation"
      >
        <div className="grid grid-cols-4 h-14">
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
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
                  active ? 'text-brand' : 'text-muted-foreground hover:text-foreground'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
