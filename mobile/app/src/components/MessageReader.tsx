import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Forward,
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
  translations?: Record<string, string> | null;
  translatedText?: string | null;
}>(({ message, darkMode, translations, translatedText }) => {
  const [height, setHeight] = useState(220);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const srcDoc = useMemo(
    () =>
      buildMobileEmailSrcDoc({
        html: message.HTML,
        text: message.Text,
        darkMode,
        allowRemoteImages: true,
        buildImageUrl: (src) => rpc.buildImageUrl(src),
        translations,
        translatedText,
      }),
    [message.HTML, message.Text, darkMode, translations, translatedText],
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
        const clamped = Math.max(120, Math.min(ev.data.height + 16, 24000));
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
      scrolling="no"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full border-0 bg-transparent overflow-hidden"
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
  const [expandedDetailsIds, setExpandedDetailsIds] = useState<Set<number>>(new Set());
  const [appliedLabels, setAppliedLabels] = useState<AppliedLabel[]>([]);
  const [showLabelModal, setShowLabelModal] = useState(false);
  const [loading, setLoading] = useState(true);

  // Reader AI states (macOS-style in-place HTML translation)
  const [summaryText, setSummaryText] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [translationsMap, setTranslationsMap] = useState<Record<string, string> | null>(null);
  const [translatedSubject, setTranslatedSubject] = useState('');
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
      const next = Math.min(1, Math.max(0, (top - 4) / 68));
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
    setExpandedDetailsIds(new Set());
    setAppliedLabels([]);
    setSummarizing(false);
    setTranslating(false);
    setTranslationsMap(null);
    setTranslatedSubject('');
    setTranslationText('');
    setShowTranslation(false);
    setCollapse(0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }

    const load = async () => {
      setLoading(true);
      setSummaryText('');
      try {
        const th = await rpc.getThread(activeThreadId);
        if (cancelled) return;
        setThread(th);

        const msgs = th.Messages ?? [];
        const latest = msgs[msgs.length - 1];
        if (latest) {
          setExpandedIds(new Set([latest.ID]));
          const full = await rpc.getMessage(latest.ID, true);
          if (!cancelled) {
            setLoadedMessages({ [latest.ID]: full });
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
      const full = await rpc.getMessage(msgId, true);
      setLoadedMessages((prev) => ({ ...prev, [msgId]: full }));
    }
  };

  const toggleDetails = (msgId: number) => {
    setExpandedDetailsIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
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

  const hasInlineTranslations = Boolean(translationsMap && Object.keys(translationsMap).length > 0);
  const hasTranslation = hasInlineTranslations || Boolean(translatedSubject) || Boolean(translationText);

  const runTranslate = async () => {
    if (!replyTargetId) return;
    if (hasTranslation && !translating) {
      setShowTranslation((prev) => !prev);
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
    setTranslationsMap(null);
    setTranslatedSubject('');
    setTranslationText('');
    setTranslating(true);
    setShowTranslation(true);

    let receivedAny = false;
    let hadError = false;
    let mergedMap: Record<string, string> = {};
    const flushTranslation = () => {
      aiFlushTimerRef.current = null;
      const chunk = aiPendingBufferRef.current;
      if (!chunk) return;
      aiPendingBufferRef.current = '';
      setTranslationText((prev) => prev + chunk);
    };

    aiCancelRef.current = rpc.runSkill(
      'translate',
      { Kind: 'message', ID: replyTargetId, PreserveHTML: true },
      {
        onMessage: (ev) => {
          if (ev.Kind === 'text') {
            if (ev.Translations && Object.keys(ev.Translations).length > 0) {
              receivedAny = true;
              mergedMap = { ...mergedMap, ...ev.Translations };
              setTranslationsMap(mergedMap);
            }
            if (ev.Subject) {
              receivedAny = true;
              setTranslatedSubject(ev.Subject);
            }
            if (ev.Text) {
              receivedAny = true;
              aiPendingBufferRef.current += ev.Text;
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
          if (!receivedAny) setShowTranslation(false);
        },
        onEnd: () => {
          flushTranslation();
          setTranslating(false);
          if (!receivedAny && !hadError) {
            setShowTranslation(false);
            showToast(t('aiAlreadyInReadingLang'), 'info');
          }
        },
      },
    );
  };

  const isCollapsed = collapse > 0.35;
  const displaySubject =
    showTranslation && translatedSubject ? translatedSubject : thread?.Subject || '(No Subject)';
  const latestSenderName = latestMessage ? parseSenderName(latestMessage.From).name : '';
  const targetIsHtml = Boolean(loadedMessages[replyTargetId]?.HTML?.trim());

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
      {/* Top Reader Toolbar (macOS-style scroll-linked collapsing header) */}
      <header
        className={`glass-bar shrink-0 border-b pt-safe transition-colors ${
          isCollapsed ? 'border-border shadow-xs' : 'border-border/40'
        }`}
      >
        <div
          className="flex items-center gap-1 px-2 transition-[padding] duration-150"
          style={{
            paddingTop: `${Math.round(6 - collapse * 4)}px`,
            paddingBottom: `${Math.round(6 - collapse * 4)}px`,
          }}
        >
          <button
            type="button"
            onClick={() => openThread(null)}
            className="shrink-0 rounded-xl p-1.5 hover:bg-muted active:scale-95 transition"
            aria-label={t('back')}
          >
            <ArrowLeft className={isCollapsed ? 'w-4 h-4' : 'w-5 h-5'} />
          </button>

          {/* Compact 1-line Subject + Sender fades in smoothly as user scrolls */}
          <div
            className="min-w-0 flex-1 overflow-hidden"
            style={{
              opacity: collapse,
              transform: `translate3d(0, ${(1 - collapse) * 6}px, 0)`,
              pointerEvents: isCollapsed ? 'auto' : 'none',
            }}
          >
            <div className="truncate text-[13px] font-semibold leading-tight">{displaySubject}</div>
            {latestSenderName && (
              <div className="truncate text-[10px] text-muted-foreground leading-tight">{latestSenderName}</div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {isCollapsed ? (
              <>
                <button
                  type="button"
                  onClick={runSummarize}
                  disabled={summarizing}
                  className="rounded-lg p-1.5 text-brand hover:bg-muted disabled:opacity-50"
                  aria-label={t('aiSummarize')}
                >
                  {summarizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void runTranslate()}
                  disabled={translating}
                  className={`rounded-lg p-1.5 hover:bg-muted disabled:opacity-50 ${
                    showTranslation && hasTranslation
                      ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                      : 'text-indigo-500'
                  }`}
                  aria-label={t('aiTranslate')}
                >
                  {translating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleStar()}
                  className="rounded-lg p-1.5 hover:bg-muted"
                  aria-label={isStarred ? t('unstar') : t('star')}
                >
                  <Star className={`w-4 h-4 ${isStarred ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleArchive()}
                  className="rounded-xl p-1.5 hover:bg-muted"
                  aria-label={t('archive')}
                >
                  <Archive className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  className="rounded-xl p-1.5 text-destructive hover:bg-muted"
                  aria-label={t('delete')}
                >
                  <Trash2 className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowLabelModal(true)}
                  className="rounded-xl p-1.5 hover:bg-muted"
                  aria-label={t('applyLabel')}
                >
                  <Tag className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleStar()}
                  className="rounded-xl p-1.5 hover:bg-muted"
                  aria-label={isStarred ? t('unstar') : t('star')}
                >
                  <Star className={`w-[18px] h-[18px] ${isStarred ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Thread Content */}
      <div
        ref={scrollContainerRef}
        onScroll={handleReaderScroll}
        className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2.5"
      >
        {loading && !thread ? (
          <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
            <Loader2 className="w-5 h-5 mr-2 animate-spin" />
            {t('loading')}
          </div>
        ) : (
          <>
            {/* Expanded Subject, Labels & Reader AI Bar — shrinks & fades cleanly into the sticky top bar */}
            <div
              className="space-y-2 origin-top will-change-transform"
              style={{
                opacity: Math.max(0.08, 1 - collapse * 1.15),
                transform: `translate3d(0, ${-collapse * 10}px, 0) scale(${1 - collapse * 0.08})`,
              }}
            >
              <h1 className="px-0.5 text-[17px] font-bold leading-snug">{displaySubject}</h1>
              {appliedLabels.length > 0 && (
                <div className="flex flex-wrap gap-1 px-0.5">
                  {appliedLabels.map((lbl) => (
                    <span
                      key={lbl.ID}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium"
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

              {/* Compact 1-row Reader AI Bar */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-surface p-1.5">
                <button
                  type="button"
                  onClick={runSummarize}
                  disabled={summarizing}
                  className="flex items-center gap-1 rounded-lg bg-card px-2.5 py-1 text-xs font-medium shadow-xs hover:bg-muted disabled:opacity-60"
                >
                  {summarizing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" /> : <Sparkles className="w-3.5 h-3.5 text-brand" />}
                  {t('aiSummarize')}
                </button>

                <button
                  type="button"
                  onClick={() => void runTranslate()}
                  disabled={translating}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium shadow-xs disabled:opacity-60 ${
                    showTranslation && hasTranslation
                      ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                      : 'bg-card hover:bg-muted'
                  }`}
                >
                  {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" /> : <Languages className="w-3.5 h-3.5 text-indigo-500" />}
                  {hasTranslation
                    ? showTranslation
                      ? t('aiShowOriginal')
                      : t('aiShowTranslation')
                    : t('aiTranslate')}
                </button>

                <button
                  type="button"
                  onClick={() => replyTargetId && askWitAboutMessage(replyTargetId)}
                  className="flex items-center gap-1 rounded-lg bg-brand/12 px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand/20"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {t('askWitAboutMail')}
                </button>
              </div>
            </div>

            {/* AI Summary Card */}
            {(summaryText || summarizing) && (
              <div className="rounded-2xl border border-blue-500/25 bg-blue-500/5 p-3 space-y-1.5">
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

            {/* Slim In-Place Translation Status Pill */}
            {(translating || (showTranslation && hasTranslation)) && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/8 px-3 py-1.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-indigo-600 dark:text-indigo-400">
                  {translating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Languages className="w-3.5 h-3.5" />
                  )}
                  {translating ? t('aiGenerating') : t('aiTranslate')}
                </span>
                {!translating && (
                  <button
                    type="button"
                    onClick={() => setShowTranslation(false)}
                    className="font-semibold text-indigo-600 dark:text-indigo-400"
                  >
                    {t('aiShowOriginal')}
                  </button>
                )}
              </div>
            )}

            {/* Fallback plain-text translation card ONLY if HTML email had no inline map */}
            {showTranslation && !translating && targetIsHtml && !hasInlineTranslations && translationText && (
              <div className="rounded-2xl border border-indigo-500/25 bg-indigo-500/5 p-3 space-y-1">
                <div className="whitespace-pre-wrap text-sm leading-relaxed">{translationText}</div>
              </div>
            )}

            {/* Thread Messages */}
            <div className="space-y-2.5">
              {messages.map((summary) => {
                const expanded = expandedIds.has(summary.ID);
                const full = loadedMessages[summary.ID];
                const sender = parseSenderName(summary.From);
                const detailsOpen = expandedDetailsIds.has(summary.ID);
                const isTranslationTarget = summary.ID === replyTargetId;

                return (
                  <article
                    key={summary.ID}
                    className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs"
                  >
                    {/* Compact Message Header */}
                    <button
                      type="button"
                      onClick={() => void toggleExpandMessage(summary.ID)}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left"
                    >
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${avatarColor(
                          sender.email || sender.name,
                        )}`}
                      >
                        {getInitials(sender.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold">{sender.name}</span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatRelativeDate(summary.Date, locale)}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">{sender.email}</div>
                        {!expanded && (
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{summary.Snippet}</p>
                        )}
                      </div>
                      {expanded ? (
                        <ChevronUp className="w-4 h-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" />
                      )}
                    </button>

                    {expanded && full && (
                      <div className="border-t border-border/70 px-3 pb-3 pt-2 space-y-2">
                        {/* Compact collapsible recipient details & security warning */}
                        {((full.To && full.To.length > 0) ||
                          (full.Cc && full.Cc.length > 0) ||
                          full.Security?.Status === 'verified') && (
                          <div className="text-[11px] text-muted-foreground">
                            <button
                              type="button"
                              onClick={() => toggleDetails(full.ID)}
                              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                            >
                              <span className="truncate max-w-[72vw]">
                                {t('toLabel')}: {full.To?.join(', ') || '—'}
                              </span>
                              {full.Security?.Status === 'verified' && (
                                <ShieldCheck className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              )}
                              {detailsOpen ? (
                                <ChevronUp className="w-3 h-3 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3 h-3 shrink-0" />
                              )}
                            </button>
                            {detailsOpen && (
                              <div className="mt-1.5 space-y-1 rounded-lg bg-surface px-2.5 py-1.5">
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
                                  <div className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                    <ShieldCheck className="w-3 h-3" />
                                    {t('verifiedSender')}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {(full.Security?.Status === 'warning' || full.Security?.Status === 'danger') && (
                          <div className="flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300">
                            <ShieldAlert className="w-4 h-4 shrink-0" />
                            <span>{full.Security.Summary || t('securityWarning')}</span>
                          </div>
                        )}

                        {/* Email Body (always loads remote images directly; translates in-place when active) */}
                        <EmailBodyFrame
                          message={full}
                          darkMode={darkMode}
                          translations={showTranslation && isTranslationTarget ? translationsMap : null}
                          translatedText={showTranslation && isTranslationTarget ? translationText : null}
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

      {/* Compact Bottom Reply / Reply All / Forward Bar */}
      <footer className="glass-bar shrink-0 border-t border-border px-3 py-1.5 pb-safe">
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() =>
              openCompose({
                mode: 'reply',
                sourceMessageId: replyTargetId,
                accountId: latestMessage ? undefined : 1,
              })
            }
            className="flex items-center justify-center gap-1 rounded-xl border border-border bg-card py-2 text-xs font-semibold hover:bg-muted"
          >
            <Reply className="w-3.5 h-3.5" />
            {t('reply')}
          </button>
          <button
            type="button"
            onClick={() => openCompose({ mode: 'reply_all', sourceMessageId: replyTargetId })}
            className="flex items-center justify-center gap-1 rounded-xl border border-border bg-card py-2 text-xs font-semibold hover:bg-muted"
          >
            <ReplyAll className="w-3.5 h-3.5" />
            {t('replyAll')}
          </button>
          <button
            type="button"
            onClick={() => openCompose({ mode: 'forward', sourceMessageId: replyTargetId })}
            className="flex items-center justify-center gap-1 rounded-xl border border-border bg-card py-2 text-xs font-semibold hover:bg-muted"
          >
            <Forward className="w-3.5 h-3.5" />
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
