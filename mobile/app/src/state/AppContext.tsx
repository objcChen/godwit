import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { mobileBridge, type ConnectionInfo } from '../lib/bridge';
import { createTranslator, normalizeLocale, type Locale, type TranslationKey } from '../lib/i18n';
import { rpc } from '../lib/rpc';
import { createSseLifecycleManager } from '../lib/sseManager';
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
export type SettingsSection = 'root' | 'accounts' | 'ai' | 'rules' | 'general';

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
  settingsSection: SettingsSection;
  setSettingsSection: (section: SettingsSection) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  handleBack: () => boolean;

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
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('root');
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
  const toastTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const accountsRef = useRef<Account[]>(accounts);
  accountsRef.current = accounts;
  const mailboxRef = useRef<ActiveMailbox>(mailbox);
  mailboxRef.current = mailbox;
  const nextCursorRef = useRef<string>(nextCursor);
  nextCursorRef.current = nextCursor;
  const threadsRef = useRef<ThreadSummary[]>(threads);
  threadsRef.current = threads;
  const loadedMailboxKeyRef = useRef<string>('');

  const metadataInFlightRef = useRef(false);
  const metadataDirtyRef = useRef(false);
  const foldersInFlightRef = useRef(false);
  const foldersDirtyRef = useRef(false);
  const threadsInFlightRef = useRef(false);
  const appendInFlightRef = useRef(false);
  const threadsDirtyRef = useRef(false);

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

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    };
  }, []);

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
    toastTimersRef.current.add(timer);
  }, []);

  const refreshFoldersOnly = useCallback(async () => {
    if (foldersInFlightRef.current) {
      foldersDirtyRef.current = true;
      return;
    }
    foldersInFlightRef.current = true;
    try {
      do {
        foldersDirtyRef.current = false;
        const accs = accountsRef.current;
        if (accs.length === 0) break;
        const folderEntries = await Promise.all(
          accs.map(async (acc) => {
            const fs = await rpc.listFolders(acc.ID);
            return [acc.ID, fs ?? []] as const;
          }),
        );
        const map: Record<number, Folder[]> = {};
        for (const [accId, fs] of folderEntries) {
          map[accId] = fs;
        }
        setFoldersByAccount(map);
      } while (foldersDirtyRef.current);
    } catch {
      // Non-fatal; next full metadata refresh will recover
    } finally {
      foldersInFlightRef.current = false;
    }
  }, []);

  const refreshMetadata = useCallback(async () => {
    if (metadataInFlightRef.current) {
      metadataDirtyRef.current = true;
      return;
    }
    metadataInFlightRef.current = true;
    try {
      do {
        metadataDirtyRef.current = false;
        const [accs, lbls, views, st, drfts, obx] = await Promise.all([
          rpc.listAccounts(),
          rpc.listLabels(),
          rpc.savedViews(),
          rpc.getSettings(),
          rpc.listDrafts(0),
          rpc.listOutbox(0),
        ]);
        const safeAccs = accs ?? [];
        accountsRef.current = safeAccs;
        setAccounts(safeAccs);
        setLabels(lbls ?? []);
        setSavedViews(views ?? []);
        if (st) setSettings(st);
        setDrafts(drfts ?? []);
        setOutbox(obx ?? []);

        const folderEntries = await Promise.all(
          safeAccs.map(async (acc) => {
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
      } while (metadataDirtyRef.current);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
    } finally {
      metadataInFlightRef.current = false;
    }
  }, []);

  const refreshThreads = useCallback(async (append = false) => {
    if (append) {
      if (appendInFlightRef.current || threadsInFlightRef.current || !nextCursorRef.current) {
        return;
      }
      appendInFlightRef.current = true;
    } else {
      if (threadsInFlightRef.current) {
        threadsDirtyRef.current = true;
        return;
      }
      threadsInFlightRef.current = true;
    }
    setLoadingThreads(true);
    try {
      let runAppend = append;
      do {
        threadsDirtyRef.current = false;
        const activeMailbox = mailboxRef.current;
        if (activeMailbox.kind === 'drafts') {
          const drfts = await rpc.listDrafts(activeMailbox.accountId);
          setDrafts(drfts ?? []);
          setThreads([]);
          nextCursorRef.current = '';
          setNextCursor('');
          continue;
        }
        if (activeMailbox.kind === 'outbox') {
          const items = await rpc.listOutbox(activeMailbox.accountId);
          setOutbox(items ?? []);
          setThreads([]);
          nextCursorRef.current = '';
          setNextCursor('');
          continue;
        }
        if (activeMailbox.kind === 'savedView') {
          const vc = await rpc.viewContents(activeMailbox.viewId, 50);
          const flattened = (vc?.Groups ?? []).flatMap((g) => g.Items ?? []);
          setThreads(flattened);
          nextCursorRef.current = '';
          setNextCursor('');
          continue;
        }

        let view: MailView = { Unified: 'inbox' };
        let mbKey = 'unified:inbox';
        if (activeMailbox.kind === 'unified') {
          view = { Unified: activeMailbox.unified };
          mbKey = `unified:${activeMailbox.unified}`;
        } else if (activeMailbox.kind === 'folder') {
          view = { FolderID: activeMailbox.folderId };
          mbKey = `folder:${activeMailbox.folderId}`;
        } else if (activeMailbox.kind === 'label') {
          view = { LabelID: activeMailbox.labelId };
          mbKey = `label:${activeMailbox.labelId}`;
        }

        const isAppend = runAppend;
        const preserveCount =
          !isAppend && loadedMailboxKeyRef.current === mbKey && threadsRef.current.length > 25
            ? Math.min(200, threadsRef.current.length)
            : 25;
        const page = await rpc.listThreads(
          view,
          isAppend ? nextCursorRef.current : '',
          isAppend ? 25 : preserveCount,
        );
        const items = page?.Items ?? [];
        const cursor = page?.NextCursor ?? '';
        loadedMailboxKeyRef.current = mbKey;
        nextCursorRef.current = cursor;
        setThreads((prev) => {
          if (!isAppend) return items;
          const seen = new Set(prev.map((item) => item.ID));
          const unique = items.filter((item) => !seen.has(item.ID));
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
        setNextCursor(cursor);
        setEngineError(null);
        runAppend = false;
      } while (!append && threadsDirtyRef.current);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
    } finally {
      if (append) {
        appendInFlightRef.current = false;
      } else {
        threadsInFlightRef.current = false;
      }
      setLoadingThreads(false);
    }
  }, []);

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
  }, [connection, mailbox, refreshThreads]);

  // Subscribe to live backend SSE events with coalescing, exponential backoff,
  // and visibility/offline pause-resume. Never tears down on mailbox/cursor changes.
  useEffect(() => {
    if (!connection) return;
    return createSseLifecycleManager({
      subscribe: (handlers) => rpc.subscribeEvents(handlers),
      onRefresh: (scope) => {
        if (scope.metadata) {
          void refreshMetadata();
        } else if (scope.folders) {
          void refreshFoldersOnly();
        }
        if (scope.threads) {
          void refreshThreads(false);
        }
      },
      onResumeFromHidden: () => {
        void (async () => {
          if (connection.mode === 'native') {
            try {
              mobileBridge.resetCache();
              const fresh = await mobileBridge.getConnectionInfo();
              rpc.setConnection(fresh);
              if (fresh.port !== connection.port || fresh.token !== connection.token) {
                setConnection(fresh);
                return;
              }
            } catch {
              // keep existing connection
            }
          }
          await Promise.all([refreshFoldersOnly(), refreshThreads(false)]);
        })();
      },
    });
  }, [connection, refreshFoldersOnly, refreshMetadata, refreshThreads]);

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

  const closeCompose = useCallback(() => setComposeRequest(null), []);
  const clearWitQuotedMessage = useCallback(() => setWitQuotedMessageId(null), []);

  const value = useMemo<AppContextValue>(
    () => ({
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
      settingsSection,
      setSettingsSection,
      drawerOpen,
      setDrawerOpen,
      handleBack: () => {
        if (composeRequest) {
          closeCompose();
          return true;
        }
        if (drawerOpen) {
          setDrawerOpen(false);
          return true;
        }
        if (activeThreadId !== null) {
          setActiveThreadId(null);
          return true;
        }
        if (activeTab === 'settings' && settingsSection !== 'root') {
          setSettingsSection('root');
          return true;
        }
        if (activeTab !== 'mail') {
          setActiveTab('mail');
          return true;
        }
        if (mailbox.kind !== 'unified' || mailbox.unified !== 'inbox') {
          setMailbox({ kind: 'unified', unified: 'inbox', titleKey: 'unifiedInbox' });
          return true;
        }
        return false;
      },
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
      closeCompose,
      witQuotedMessageId,
      askWitAboutMessage,
      clearWitQuotedMessage,
      toasts,
      showToast,
    }),
    [
      connection,
      online,
      engineError,
      bootEngine,
      locale,
      t,
      darkMode,
      settings,
      updateSettings,
      activeTab,
      settingsSection,
      drawerOpen,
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
      composeRequest,
      closeCompose,
      witQuotedMessageId,
      askWitAboutMessage,
      clearWitQuotedMessage,
      toasts,
      showToast,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
