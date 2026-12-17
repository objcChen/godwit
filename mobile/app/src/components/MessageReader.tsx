import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Forward,
  Image as ImageIcon,
  Languages,
  Loader2,
  Paperclip,
  Reply,
  ReplyAll,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { mobileBridge } from '../lib/bridge';
import { avatarColor, formatBytes, formatRelativeDate, getInitials, parseSenderName } from '../lib/format';
import { buildMobileEmailSrcDoc } from '../lib/htmlSanitizer';
import { rpc } from '../lib/rpc';
import { useSwipeBack } from '../lib/useSwipeBack';
import { useApp } from '../state/AppContext';
import type { AppliedLabel, AttachmentInfo, Message, Thread } from '../types/godwit';

const EmailBodyFrame = React.memo<{
  message: Message;
  darkMode: boolean;
  allowRemoteImages: boolean;
}>(({ message, darkMode, allowRemoteImages }) => {
  const [height, setHeight] = useState(220);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const srcDoc = useMemo(
    () =>
      buildMobileEmailSrcDoc({
        html: message.HTML,
        text: message.Text,
        darkMode,
        allowRemoteImages,
        buildImageUrl: (src) => rpc.buildImageUrl(src),
      }),
    [message.HTML, message.Text, darkMode, allowRemoteImages],
  );

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === iframeRef.current?.contentWindow &&
        ev.data &&
        typeof ev.data === 'object' &&
        ev.data.type === 'godwit-reader-height' &&
        typeof ev.data.height === 'number'
      ) {
        const clamped = Math.max(120, Math.min(ev.data.height + 16, 4200));
        setHeight((prev) => (Math.abs(prev - clamped) > 2 ? clamped : prev));
      }
    };
    window.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('message', onMsg);
      if (iframeRef.current) {
        iframeRef.current.srcdoc = '';
      }
    };
  }, []);

  return (
    <iframe
      ref={iframeRef}
      title={`Message ${message.ID}`}
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full border-0 bg-transparent"
    />
  );
});
EmailBodyFrame.displayName = 'EmailBodyFrame';

export const MessageReader: React.FC = () => {
  const {
    activeThreadId,
    openThread,
    openCompose,
    askWitAboutMessage,
    refreshThreads,
    refreshMetadata,
    darkMode,
    settings,
    updateSettings,
    connection,
    labels,
    locale,
    t,
    showToast,
  } = useApp();

  const [thread, setThread] = useState<Thread | null>(null);
  const [loadedMessages, setLoadedMessages] = useState<Record<number, Message>>({});
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [remoteLoadedIds, setRemoteLoadedIds] = useState<Set<number>>(new Set());
  const [appliedLabels, setAppliedLabels] = useState<AppliedLabel[]>([]);
  const [showLabelModal, setShowLabelModal] = useState(false);
  const [loading, setLoading] = useState(true);

  // Reader AI states
  const [summaryText, setSummaryText] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [translationText, setTranslationText] = useState('');
  const [translating, setTranslating] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);

  // macOS-style scroll-linked header collapse progress in [0, 1]
  const [collapse, setCollapse] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);

  const swipeBack = useSwipeBack({
    onBack: () => openThread(null),
    enabled: !showLabelModal,
  });

  const handleReaderScroll = () => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const top = scrollContainerRef.current?.scrollTop ?? 0;
      const next = Math.min(1, Math.max(0, (top - 8) / 76));
      setCollapse((prev) => (Math.abs(prev - next) > 0.02 || next === 0 || next === 1 ? next : prev));
    });
  };

  const aiCancelRef = useRef<(() => void) | null>(null);
  const aiFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiPendingBufferRef = useRef('');

  const clearAiFlush = () => {
    if (aiFlushTimerRef.current !== null) {
      clearTimeout(aiFlushTimerRef.current);
      aiFlushTimerRef.current = null;
    }
    aiPendingBufferRef.current = '';
  };

  useEffect(() => {
    return () => {
      aiCancelRef.current?.();
      clearAiFlush();
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeThreadId) return;
    let cancelled = false;

    // Immediately release previous thread's HTML payloads and cancel active AI streams.
    aiCancelRef.current?.();
    aiCancelRef.current = null;
    clearAiFlush();
    setThread(null);
    setLoadedMessages({});
    setExpandedIds(new Set());
    setRemoteLoadedIds(new Set());
    setAppliedLabels([]);
    setSummarizing(false);
    setTranslating(false);
    setCollapse(0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }

    const load = async () => {
      setLoading(true);
      setSummaryText('');
      setTranslationText('');
      setShowTranslation(false);
      try {
        const th = await rpc.getThread(activeThreadId);
        if (cancelled) return;
        setThread(th);

        const msgs = th.Messages ?? [];
        const latest = msgs[msgs.length - 1];
        if (latest) {
          setExpandedIds(new Set([latest.ID]));
          const autoRemote = (settings?.RemoteImages || 'auto') === 'auto';
          const full = await rpc.getMessage(latest.ID, autoRemote);
          if (!cancelled) {
            setLoadedMessages({ [latest.ID]: full });
            if (autoRemote) setRemoteLoadedIds(new Set([latest.ID]));
          }
          // Mark unread messages read
          const unreadIds = msgs
            .filter((m) => !(m.Flags ?? []).includes('\\Seen'))
            .map((m) => m.ID);
          if (unreadIds.length > 0) {
            await rpc.setFlags(unreadIds, ['\\Seen'], []);
            void refreshThreads(false);
            void refreshMetadata();
          }
          const lblMap = await rpc.messageLabels([latest.ID]);
          if (!cancelled) {
            setAppliedLabels(lblMap?.[latest.ID] ?? []);
          }
        }
      } catch (err) {
        if (!cancelled) showToast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [activeThreadId]);

  if (!activeThreadId) return null;

  const messages = thread?.Messages ?? [];
  const replyTargetId = thread?.ReplyTarget || messages[messages.length - 1]?.ID || 0;
  const latestMessage = loadedMessages[replyTargetId] ?? messages[messages.length - 1];
  const isStarred = messages.some((m) => (m.Flags ?? []).includes('\\Flagged'));

  const toggleExpandMessage = async (msgId: number) => {
    const next = new Set(expandedIds);
    if (next.has(msgId)) {
      next.delete(msgId);
      setExpandedIds(next);
      return;
    }
    next.add(msgId);
    setExpandedIds(next);
    if (!loadedMessages[msgId]) {
      const autoRemote = (settings?.RemoteImages || 'auto') === 'auto';
      const full = await rpc.getMessage(msgId, autoRemote);
      setLoadedMessages((prev) => ({ ...prev, [msgId]: full }));
      if (autoRemote) setRemoteLoadedIds((prev) => new Set(prev).add(msgId));
    }
  };

  const handleLoadRemoteImages = async (msgId: number) => {
    const full = await rpc.getMessage(msgId, true);
    setLoadedMessages((prev) => ({ ...prev, [msgId]: full }));
    setRemoteLoadedIds((prev) => new Set(prev).add(msgId));
  };

  const handleTrustSender = async (from: string, msgId: number) => {
    await rpc.trustImageSender(from);
    await handleLoadRemoteImages(msgId);
    showToast(t('trustSender'), 'success');
  };

  const handleArchive = async () => {
    await rpc.archiveThreads([activeThreadId]);
    showToast(t('archivedMsg'), 'success');
    openThread(null);
    await refreshThreads(false);
    await refreshMetadata();
  };

  const handleDelete = async () => {
    const ids = messages.map((m) => m.ID);
    if (ids.length) await rpc.deleteMessages(ids);
    showToast(t('movedToTrash'), 'success');
    openThread(null);
    await refreshThreads(false);
    await refreshMetadata();
  };

  const handleToggleStar = async () => {
    if (!replyTargetId) return;
    if (isStarred) {
      await rpc.setFlags([replyTargetId], [], ['\\Flagged']);
    } else {
      await rpc.setFlags([replyTargetId], ['\\Flagged'], []);
    }
    const updated = await rpc.getThread(activeThreadId);
    setThread(updated);
    await refreshThreads(false);
  };

  const handleToggleLabel = async (labelId: number) => {
    if (!replyTargetId) return;
    const hasIt = appliedLabels.some((l) => l.ID === labelId);
    await rpc.setLabel([replyTargetId], labelId, !hasIt);
    const map = await rpc.messageLabels([replyTargetId]);
    setAppliedLabels(map?.[replyTargetId] ?? []);
    await refreshMetadata();
  };

  const handleShareAttachment = async (att: AttachmentInfo) => {
    try {
      const [localPath] = await rpc.getAttachment(att.ID);
      const url = rpc.buildAttachmentUrl(att.ID, true);
      await mobileBridge.shareFile({
        path: localPath || url,
        mimeType: att.ContentType,
        title: att.Filename,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const runSummarize = () => {
    if (!replyTargetId) return;
    aiCancelRef.current?.();
    clearAiFlush();
    setSummaryText('');
    setSummarizing(true);
    scrollContainerRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
    const flushSummary = () => {
      aiFlushTimerRef.current = null;
      const chunk = aiPendingBufferRef.current;
      if (!chunk) return;
      aiPendingBufferRef.current = '';
      setSummaryText((prev) => prev + chunk);
    };
    aiCancelRef.current = rpc.runSkill(
      'summarize',
      { Kind: 'message', ID: replyTargetId },
      {
        onMessage: (ev) => {
          if (ev.Kind === 'text' && ev.Text) {
            aiPendingBufferRef.current += ev.Text;
            if (aiFlushTimerRef.current === null) {
              aiFlushTimerRef.current = setTimeout(flushSummary, 32);
            }
          } else if (ev.Kind === 'error' && ev.Err) {
            showToast(ev.Err.Msg || ev.Err.Code || 'AI error', 'error');
          }
        },
        onError: (err) => {
          flushSummary();
          showToast(err.message, 'error');
          setSummarizing(false);
        },
        onEnd: () => {
          flushSummary();
          setSummarizing(false);
        },
      },
    );
  };

  const runTranslate = async () => {
    if (!replyTargetId) return;
    if (translationText && !translating) {
      const next = !showTranslation;
      setShowTranslation(next);
      if (next) scrollContainerRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
      return;
    }

    // Ensure mobile does not stay stuck on macOS-only system-translation or missing reading language.
    try {
      const patch: Partial<NonNullable<typeof settings>> = {};
      if (
        settings?.Translator === 'plugin/system-translation' &&
        (connection?.platform === 'android' || connection?.platform === 'ios')
      ) {
        patch.Translator = '';
      }
      if (settings && !settings.ReadingLanguage && !settings.UILanguage) {
        const nav = (typeof navigator !== 'undefined' ? navigator.language : '').toLowerCase();
        patch.ReadingLanguage = nav.startsWith('zh')
          ? nav.includes('tw') || nav.includes('hk') || nav.includes('hant')
            ? 'zh-Hant'
            : 'zh-Hans'
          : 'zh-Hans';
      }
      if (Object.keys(patch).length > 0) {
        await updateSettings(patch);
      }
    } catch {
      // Proceed and let backend report any settings/model error clearly.
    }

    aiCancelRef.current?.();
    clearAiFlush();
    setTranslationText('');
    setTranslating(true);
    setShowTranslation(true);
    scrollContainerRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });

    let receivedText = false;
    let hadError = false;
    const flushTranslation = () => {
      aiFlushTimerRef.current = null;
      const chunk = aiPendingBufferRef.current;
      if (!chunk) return;
      aiPendingBufferRef.current = '';
      setTranslationText((prev) => prev + chunk);
    };

    aiCancelRef.current = rpc.runSkill(
      'translate',
      { Kind: 'message', ID: replyTargetId, PreserveHTML: false },
      {
        onMessage: (ev) => {
          if (ev.Kind === 'text') {
            let piece = ev.Text || '';
            if (!piece && ev.Translations) {
              piece = Object.values(ev.Translations).filter(Boolean).join('\n\n');
            }
            if (piece) {
              receivedText = true;
              aiPendingBufferRef.current += piece;
              if (aiFlushTimerRef.current === null) {
                aiFlushTimerRef.current = setTimeout(flushTranslation, 32);
              }
            }
          } else if (ev.Kind === 'error' && ev.Err) {
            hadError = true;
            showToast(ev.Err.Msg || ev.Err.Code || 'AI error', 'error');
          }
        },
        onError: (err) => {
          hadError = true;
          flushTranslation();
          showToast(err.message, 'error');
          setTranslating(false);
          if (!receivedText) setShowTranslation(false);
        },
        onEnd: () => {
          flushTranslation();
          setTranslating(false);
          if (!receivedText && !hadError) {
            setShowTranslation(false);
            showToast(t('aiAlreadyInReadingLang'), 'info');
          }
        },
      },
    );
  };

  const isCollapsed = collapse > 0.45;

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-background"
      {...swipeBack.bind}
      style={
        swipeBack.offsetX > 0
          ? {
              transform: `translate3d(${swipeBack.offsetX}px, 0, 0)`,
              transition: swipeBack.dragging ? 'none' : 'transform 180ms ease-out',
              boxShadow: '-8px 0 24px rgba(0, 0, 0, 0.16)',
            }
          : undefined
      }
    >
      {/* Top Reader Toolbar (macOS-style scroll-linked compact header) */}
      <header
        className={`glass-bar shrink-0 border-b pt-safe transition-colors ${
          isCollapsed ? 'border-border shadow-xs' : 'border-border/50'
        }`}
      >
        <div
          className="flex items-center gap-1.5 px-2 transition-[padding] duration-150"
          style={{ paddingTop: `${8 - collapse * 3}px`, paddingBottom: `${8 - collapse * 3}px` }}
        >
          <button
            type="button"
            onClick={() => openThread(null)}
            className="shrink-0 rounded-xl p-2 hover:bg-muted active:scale-95 transition"
            aria-label={t('back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {/* Compact 1-line Subject fades in smoothly as user scrolls up */}
          <div
            className="min-w-0 flex-1 overflow-hidden"
            style={{
              opacity: collapse,
              transform: `translate3d(0, ${(1 - collapse) * 6}px, 0)`,
              pointerEvents: isCollapsed ? 'auto' : 'none',
            }}
          >
            <div className="truncate text-[14px] font-semibold leading-tight">
              {thread?.Subject || '(No Subject)'}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {isCollapsed && (
              <>
                <button
                  type="button"
                  onClick={runSummarize}
                  disabled={summarizing}
                  className="rounded-xl p-2 text-brand hover:bg-muted disabled:opacity-50"
                  aria-label={t('aiSummarize')}
                >
                  {summarizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void runTranslate()}
                  disabled={translating}
                  className="rounded-xl p-2 text-indigo-500 hover:bg-muted disabled:opacity-50"
                  aria-label={t('aiTranslate')}
                >
                  {translating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleArchive()}
              className="rounded-xl p-2 hover:bg-muted"
              aria-label={t('archive')}
            >
              <Archive className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              className="rounded-xl p-2 text-destructive hover:bg-muted"
              aria-label={t('delete')}
            >
              <Trash2 className="w-5 h-5" />
            </button>
            {!isCollapsed && (
              <button
                type="button"
                onClick={() => setShowLabelModal(true)}
                className="rounded-xl p-2 hover:bg-muted"
                aria-label={t('applyLabel')}
              >
                <Tag className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleToggleStar()}
              className="rounded-xl p-2 hover:bg-muted"
              aria-label={isStarred ? t('unstar') : t('star')}
            >
              <Star className={`w-5 h-5 ${isStarred ? 'fill-amber-400 text-amber-400' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* Scrollable Thread Content */}
      <div
        ref={scrollContainerRef}
        onScroll={handleReaderScroll}
        className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5"
      >
        {loading && !thread ? (
          <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
            <Loader2 className="w-5 h-5 mr-2 animate-spin" />
            {t('loading')}
          </div>
        ) : (
          <>
            {/* Expanded Subject & Label Chips — scales & fades cleanly into the sticky top bar */}
            <div
              className="space-y-2 origin-top-left will-change-transform"
              style={{
                opacity: Math.max(0.12, 1 - collapse * 1.1),
                transform: `scale(${1 - collapse * 0.06})`,
              }}
            >
              <h1 className="text-[19px] font-bold leading-snug">{thread?.Subject || '(No Subject)'}</h1>
              {appliedLabels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {appliedLabels.map((lbl) => (
                    <span
                      key={lbl.ID}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium"
                      style={{
                        backgroundColor: `${lbl.Color || '#3b82f6'}20`,
                        color: lbl.Color || '#3b82f6',
                      }}
                    >
                      <Tag className="w-3 h-3" />
                      {lbl.Name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Reader AI Bar */}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface p-2">
              <button
                type="button"
                onClick={runSummarize}
                disabled={summarizing}
                className="flex items-center gap-1.5 rounded-xl bg-card px-3 py-1.5 text-xs font-medium shadow-xs hover:bg-muted disabled:opacity-60"
              >
                {summarizing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" /> : <Sparkles className="w-3.5 h-3.5 text-brand" />}
                {t('aiSummarize')}
              </button>

              <button
                type="button"
                onClick={() => void runTranslate()}
                disabled={translating}
                className="flex items-center gap-1.5 rounded-xl bg-card px-3 py-1.5 text-xs font-medium shadow-xs hover:bg-muted disabled:opacity-60"
              >
                {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" /> : <Languages className="w-3.5 h-3.5 text-indigo-500" />}
                {translationText
                  ? showTranslation
                    ? t('aiShowOriginal')
                    : t('aiShowTranslation')
                  : t('aiTranslate')}
              </button>

              <button
                type="button"
                onClick={() => replyTargetId && askWitAboutMessage(replyTargetId)}
                className="flex items-center gap-1.5 rounded-xl bg-brand/12 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand/20"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {t('askWitAboutMail')}
              </button>
            </div>

            {/* AI Summary Card */}
            {(summaryText || summarizing) && (
              <div className="rounded-2xl border border-blue-500/25 bg-blue-500/5 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-brand">
                    <Sparkles className="w-3.5 h-3.5" />
                    {t('aiSummaryTitle')}
                  </span>
                  <button type="button" onClick={() => setSummaryText('')} className="text-muted-foreground">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {summaryText || t('aiGenerating')}
                </div>
              </div>
            )}

            {/* AI Translation Card */}
            {showTranslation && (translationText || translating) && (
              <div className="rounded-2xl border border-indigo-500/25 bg-indigo-500/5 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    <Languages className="w-3.5 h-3.5" />
                    {t('aiTranslate')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowTranslation(false)}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400"
                  >
                    {t('aiShowOriginal')}
                  </button>
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {translationText || t('aiGenerating')}
                </div>
              </div>
            )}

            {/* Thread Messages */}
            <div className="space-y-3">
              {messages.map((summary) => {
                const expanded = expandedIds.has(summary.ID);
                const full = loadedMessages[summary.ID];
                const sender = parseSenderName(summary.From);
                const allowRemote = remoteLoadedIds.has(summary.ID);

                return (
                  <article
                    key={summary.ID}
                    className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs"
                  >
                    {/* Message Header */}
                    <button
                      type="button"
                      onClick={() => void toggleExpandMessage(summary.ID)}
                      className="flex w-full items-start gap-3 p-3.5 text-left"
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ${avatarColor(
                          sender.email || sender.name,
                        )}`}
                      >
                        {getInitials(sender.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold">{sender.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {formatRelativeDate(summary.Date, locale)}
                          </span>
                        </div>
                        <div className="truncate text-xs text-muted-foreground">{sender.email}</div>
                        {!expanded && (
                          <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{summary.Snippet}</p>
                        )}
                      </div>
                      {expanded ? (
                        <ChevronUp className="w-4 h-4 shrink-0 text-muted-foreground mt-1" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground mt-1" />
                      )}
                    </button>

                    {expanded && full && (
                      <div className="border-t border-border px-3.5 pb-4 pt-3 space-y-3">
                        {/* Recipients & Security Banner */}
                        <div className="space-y-1 text-xs text-muted-foreground">
                          {full.To && full.To.length > 0 && (
                            <div>
                              <span className="font-medium text-foreground">{t('toLabel')}: </span>
                              {full.To.join(', ')}
                            </div>
                          )}
                          {full.Cc && full.Cc.length > 0 && (
                            <div>
                              <span className="font-medium text-foreground">{t('ccLabel')}: </span>
                              {full.Cc.join(', ')}
                            </div>
                          )}
                          {full.Security?.Status === 'verified' && (
                            <div className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              {t('verifiedSender')}
                            </div>
                          )}
                          {(full.Security?.Status === 'warning' || full.Security?.Status === 'danger') && (
                            <div className="flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-amber-700 dark:text-amber-300">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              <span>{full.Security.Summary || t('securityWarning')}</span>
                            </div>
                          )}
                        </div>

                        {/* Remote Images / Trackers Banner */}
                        {(full.RemoteImagesBlocked > 0 || full.TrackersBlocked > 0) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/70 px-3 py-2 text-xs">
                            <span className="flex items-center gap-1.5 text-muted-foreground">
                              <ImageIcon className="w-3.5 h-3.5" />
                              {full.RemoteImagesBlocked > 0
                                ? t('remoteImagesBlocked', { n: full.RemoteImagesBlocked })
                                : t('trackersBlocked', { n: full.TrackersBlocked })}
                            </span>
                            {full.RemoteImagesBlocked > 0 && (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleLoadRemoteImages(full.ID)}
                                  className="font-semibold text-brand"
                                >
                                  {t('loadRemoteImages')}
                                </button>
                                {!full.InJunk && (
                                  <button
                                    type="button"
                                    onClick={() => void handleTrustSender(full.From, full.ID)}
                                    className="font-medium text-muted-foreground underline"
                                  >
                                    {t('trustSender')}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Email Body */}
                        <EmailBodyFrame
                          message={full}
                          darkMode={darkMode}
                          allowRemoteImages={allowRemote}
                        />

                        {/* Attachments */}
                        {full.Attachments && full.Attachments.length > 0 && (
                          <div className="space-y-2 border-t border-border pt-3">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                              <Paperclip className="w-3.5 h-3.5" />
                              {t('attachments', { n: full.Attachments.length })}
                            </div>
                            <div className="space-y-1.5">
                              {full.Attachments.map((att) => (
                                <div
                                  key={att.ID}
                                  className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-medium">{att.Filename}</div>
                                    <div className="text-[11px] text-muted-foreground">
                                      {formatBytes(att.Size)} · {att.ContentType}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <a
                                      href={rpc.buildAttachmentUrl(att.ID, true)}
                                      download={att.Filename}
                                      className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
                                      aria-label={t('downloadShare')}
                                    >
                                      <Download className="w-4 h-4" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => void handleShareAttachment(att)}
                                      className="rounded-lg p-1.5 text-brand hover:bg-muted"
                                      aria-label={t('downloadShare')}
                                    >
                                      <Share2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Bottom Reply / Reply All / Forward Bar */}
      <footer className="glass-bar shrink-0 border-t border-border px-4 py-2.5 pb-safe">
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() =>
              openCompose({
                mode: 'reply',
                sourceMessageId: replyTargetId,
                accountId: latestMessage ? undefined : 1,
              })
            }
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-card py-2.5 text-xs font-semibold hover:bg-muted"
          >
            <Reply className="w-4 h-4" />
            {t('reply')}
          </button>
          <button
            type="button"
            onClick={() => openCompose({ mode: 'reply_all', sourceMessageId: replyTargetId })}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-card py-2.5 text-xs font-semibold hover:bg-muted"
          >
            <ReplyAll className="w-4 h-4" />
            {t('replyAll')}
          </button>
          <button
            type="button"
            onClick={() => openCompose({ mode: 'forward', sourceMessageId: replyTargetId })}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-card py-2.5 text-xs font-semibold hover:bg-muted"
          >
            <Forward className="w-4 h-4" />
            {t('forward')}
          </button>
        </div>
      </footer>

      {/* Label Picker Sheet */}
      {showLabelModal && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setShowLabelModal(false)}>
          <div
            className="w-full max-h-[65vh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">{t('manageLabels')}</h2>
              <button type="button" onClick={() => setShowLabelModal(false)} className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1">
              {labels.map((lbl) => {
                const active = appliedLabels.some((a) => a.ID === lbl.ID);
                return (
                  <button
                    key={lbl.ID}
                    type="button"
                    onClick={() => void handleToggleLabel(lbl.ID)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm ${
                      active ? 'bg-brand/12 font-semibold text-brand' : 'hover:bg-muted'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: lbl.Color || '#3b82f6' }} />
                      {lbl.Name}
                    </span>
                    {active && <span className="text-xs">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
