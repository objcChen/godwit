import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import { BottomNav } from './components/BottomNav';
import { ComposeModal } from './components/ComposeModal';
import { Drawer } from './components/Drawer';
import { MailList } from './components/MailList';
import { MessageReader } from './components/MessageReader';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { WitView } from './components/WitView';
import { AppProvider, useApp } from './state/AppContext';

declare global {
  interface Window {
    __godwitHandleBack?: () => 'handled' | 'exit';
  }
}

const AppShell: React.FC = () => {
  const {
    connection,
    online,
    engineError,
    retryConnection,
    activeTab,
    activeThreadId,
    handleBack,
    toasts,
    t,
  } = useApp();

  useEffect(() => {
    window.__godwitHandleBack = () => (handleBack() ? 'handled' : 'exit');
    return () => {
      delete window.__godwitHandleBack;
    };
  }, [handleBack]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Offline / Engine Error Banner */}
      {(!online || engineError) && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 bg-destructive px-4 py-2 text-xs font-medium text-destructive-foreground pt-safe"
        >
          <span className="flex items-center gap-2 truncate">
            {!online ? <WifiOff className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span className="truncate">{engineError || t('offlineBanner')}</span>
          </span>
          <button
            type="button"
            onClick={() => void retryConnection()}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-semibold hover:bg-white/25"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t('retry')}
          </button>
        </div>
      )}

      {/* Preview Mode Badge (web dev only, never shown in native Capacitor) */}
      {connection?.mode === 'mock' && !engineError && (
        <div className="shrink-0 bg-amber-500/15 px-4 py-1 text-center text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {t('mockModeBanner')}
        </div>
      )}

      {/* Active Tab Content */}
      <main className="relative flex-1 overflow-hidden">
        {activeTab === 'mail' && <MailList />}
        {activeTab === 'search' && <SearchView />}
        {activeTab === 'wit' && <WitView />}
        {activeTab === 'settings' && <SettingsView />}
      </main>

      {/* Bottom Navigation */}
      <BottomNav />

      {/* Overlays */}
      <Drawer />
      {activeThreadId && <MessageReader />}
      <ComposeModal />

      {/* Toasts */}
      {toasts.length > 0 && (
        <div
          className="pointer-events-none fixed left-4 right-4 z-[60] flex flex-col items-center gap-2"
          style={{ bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))' }}
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`rounded-xl px-4 py-2.5 text-xs font-medium shadow-lg ${
                toast.tone === 'error'
                  ? 'bg-destructive text-destructive-foreground'
                  : toast.tone === 'success'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-primary text-primary-foreground'
              }`}
            >
              {toast.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <AppShell />
  </AppProvider>
);

export default App;
