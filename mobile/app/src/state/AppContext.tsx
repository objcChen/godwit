import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { mobileBridge, type ConnectionInfo } from '../lib/bridge';
import { createTranslator, normalizeLocale, type Locale, type TranslationKey } from '../lib/i18n';
import { rpc } from '../lib/rpc';
import type {
  Account,
  Draft,
  Folder,
  Label,
  MailView,
  OutboxItem,
  SavedView,
  Settings,
  ThreadSummary,
} from '../types/godwit';

export type NavTab = 'mail' | 'search' | 'wit' | 'settings';

export type ActiveMailbox =
  | { kind: 'unified'; unified: 'inbox' | 'starred'; titleKey: TranslationKey }
  | { kind: 'folder'; folderId: number; accountId: number; title: string; role: string }
  | { kind: 'label'; labelId: number; title: string; color: string }
  | { kind: 'savedView'; viewId: number; title: string }
  | { kind: 'drafts'; accountId: number }
  | { kind: 'outbox'; accountId: number };

export interface ComposeRequest {
  draft?: Draft;
  accountId?: number;
  mode?: 'new' | 'reply' | 'reply_all' | 'forward';
  sourceMessageId?: number;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

interface AppContextValue {
  connection: ConnectionInfo | null;
  online: boolean;
  engineError: string | null;
  retryConnection: () => Promise<void>;
  locale: Locale;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  darkMode: boolean;
  settings: Settings | null;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;

  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;

  accounts: Account[];
  foldersByAccount: Record<number, Folder[]>;
  labels: Label[];
  savedViews: SavedView[];
  drafts: Draft[];
  outbox: OutboxItem[];
  refreshMetadata: () => Promise<void>;

  mailbox: ActiveMailbox;
  selectMailbox: (m: ActiveMailbox) => void;
  threads: ThreadSummary[];
  nextCursor: string;
  loadingThreads: boolean;
  syncing: boolean;
  refreshThreads: (append?: boolean) => Promise<void>;
  triggerSync: () => Promise<void>;

  activeThreadId: number | null;
  openThread: (threadId: number | null) => void;

  composeRequest: ComposeRequest | null;
  openCompose: (req: ComposeRequest) => void;
  closeCompose: () => void;

  witQuotedMessageId: number | null;
  askWitAboutMessage: (messageId: number) => void;
  clearWitQuotedMessage: () => void;

  toasts: ToastMessage[];
  showToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [connection, setConnection] = useState<ConnectionInfo | null>(null);
  const [online, setOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [settings, setSettings] = useState<Settings | null>(null);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : false,
  );

  const [activeTab, setActiveTab] = useState<NavTab>('mail');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [foldersByAccount, setFoldersByAccount] = useState<Record<number, Folder[]>>({});
  const [labels, setLabels] = useState<Label[]>([]);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);

  const [mailbox, setMailbox] = useState<ActiveMailbox>({
    kind: 'unified',
    unified: 'inbox',
    titleKey: 'unifiedInbox',
  });
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [activeThreadId, setActiveThreadId] = useState<number | null>(null);
  const [composeRequest, setComposeRequest] = useState<ComposeRequest | null>(null);
  const [witQuotedMessageId, setWitQuotedMessageId] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(1);

  const locale = useMemo<Locale>(() => normalizeLocale(settings?.UILanguage), [settings?.UILanguage]);
  const t = useMemo(() => createTranslator(locale), [locale]);

  const darkMode = useMemo(() => {
    const mode = settings?.Theme || 'system';
    if (mode === 'dark') return true;
    if (mode === 'light') return false;
    return systemDark;
  }, [settings?.Theme, systemDark]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  const refreshMetadata = useCallback(async () => {
    try {
      const [accs, lbls, views, st, drfts, obx] = await Promise.all([
        rpc.listAccounts(),
        rpc.listLabels(),
        rpc.savedViews(),
        rpc.getSettings(),
        rpc.listDrafts(0),
        rpc.listOutbox(0),
      ]);
      setAccounts(accs ?? []);
      setLabels(lbls ?? []);
      setSavedViews(views ?? []);
      if (st) setSettings(st);
      setDrafts(drfts ?? []);
      setOutbox(obx ?? []);

      const folderEntries = await Promise.all(
        (accs ?? []).map(async (acc) => {
          const fs = await rpc.listFolders(acc.ID);
          return [acc.ID, fs ?? []] as const;
        }),
      );
      const map: Record<number, Folder[]> = {};
      for (const [accId, fs] of folderEntries) {
        map[accId] = fs;
      }
      setFoldersByAccount(map);
      setEngineError(null);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshThreads = useCallback(
    async (append = false) => {
      setLoadingThreads(true);
      try {
        if (mailbox.kind === 'drafts') {
          const drfts = await rpc.listDrafts(mailbox.accountId);
          setDrafts(drfts ?? []);
          setThreads([]);
          setNextCursor('');
          return;
        }
        if (mailbox.kind === 'outbox') {
          const items = await rpc.listOutbox(mailbox.accountId);
          setOutbox(items ?? []);
          setThreads([]);
          setNextCursor('');
          return;
        }
        if (mailbox.kind === 'savedView') {
          const vc = await rpc.viewContents(mailbox.viewId, 50);
          const flattened = (vc?.Groups ?? []).flatMap((g) => g.Items ?? []);
          setThreads(flattened);
          setNextCursor('');
          return;
        }

        let view: MailView = { Unified: 'inbox' };
        if (mailbox.kind === 'unified') {
          view = { Unified: mailbox.unified };
        } else if (mailbox.kind === 'folder') {
          view = { FolderID: mailbox.folderId };
        } else if (mailbox.kind === 'label') {
          view = { LabelID: mailbox.labelId };
        }

        const page = await rpc.listThreads(view, append ? nextCursor : '', 40);
        const items = page?.Items ?? [];
        setThreads((prev) => (append ? [...prev, ...items] : items));
        setNextCursor(page?.NextCursor ?? '');
        setEngineError(null);
      } catch (err) {
        setEngineError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingThreads(false);
      }
    },
    [mailbox, nextCursor],
  );

  const bootEngine = useCallback(async () => {
    try {
      mobileBridge.resetCache();
      rpc.setConnection(null);
      const conn = await rpc.ensureConnected();
      setConnection(conn);
      await rpc.health();
      setEngineError(null);
      await refreshMetadata();
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
    }
  }, [refreshMetadata]);

  useEffect(() => {
    void bootEngine();
  }, [bootEngine]);

  useEffect(() => {
    if (!connection) return;
    void refreshThreads(false);
  }, [connection, mailbox]);

  // Subscribe to live backend SSE events
  useEffect(() => {
    if (!connection) return;
    const stop = rpc.subscribeEvents({
      onMessage: (ev) => {
        if (
          ev.Type === 'message.received' ||
          ev.Type === 'flags.changed' ||
          ev.Type === 'folder.updated' ||
          ev.Type === 'drafts.changed' ||
          ev.Type === 'outbox.changed' ||
          ev.Type === 'accounts.changed'
        ) {
          void refreshMetadata();
          void refreshThreads(false);
        }
      },
      onError: () => {
        // Non-fatal: event stream can reconnect on next sync/retry
      },
    });
    return stop;
  }, [connection, refreshMetadata, refreshThreads]);

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const current = settings ?? (await rpc.getSettings());
      const next = { ...current, ...patch };
      const saved = await rpc.setSettings(next);
      setSettings(saved);
    },
    [settings],
  );

  const triggerSync = useCallback(async () => {
    setSyncing(true);
    try {
      if (connection?.mode === 'native') {
        const res = await mobileBridge.syncNow();
        showToast(t('syncedCount', { n: res.newMessages }), 'success');
      } else {
        await rpc.syncNow(0);
        showToast(t('syncedCount', { n: 0 }), 'success');
      }
      await refreshMetadata();
      await refreshThreads(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncing(false);
    }
  }, [connection?.mode, refreshMetadata, refreshThreads, showToast, t]);

  const selectMailbox = useCallback((m: ActiveMailbox) => {
    setMailbox(m);
    setActiveThreadId(null);
    setActiveTab('mail');
    setDrawerOpen(false);
  }, []);

  const askWitAboutMessage = useCallback((messageId: number) => {
    setWitQuotedMessageId(messageId);
    setActiveThreadId(null);
    setActiveTab('wit');
  }, []);

  const value: AppContextValue = {
    connection,
    online,
    engineError,
    retryConnection: bootEngine,
    locale,
    t,
    darkMode,
    settings,
    updateSettings,
    activeTab,
    setActiveTab,
    drawerOpen,
    setDrawerOpen,
    accounts,
    foldersByAccount,
    labels,
    savedViews,
    drafts,
    outbox,
    refreshMetadata,
    mailbox,
    selectMailbox,
    threads,
    nextCursor,
    loadingThreads,
    syncing,
    refreshThreads,
    triggerSync,
    activeThreadId,
    openThread: setActiveThreadId,
    composeRequest,
    openCompose: setComposeRequest,
    closeCompose: () => setComposeRequest(null),
    witQuotedMessageId,
    askWitAboutMessage,
    clearWitQuotedMessage: () => setWitQuotedMessageId(null),
    toasts,
    showToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
