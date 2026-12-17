import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileEdit,
  History,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import { rpc } from '../lib/rpc';
import { useApp } from '../state/AppContext';
import type { Approval, Conversation, SkillInfo } from '../types/godwit';

export const WitView: React.FC = () => {
  const {
    witQuotedMessageId,
    clearWitQuotedMessage,
    openCompose,
    t,
    showToast,
  } = useApp();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showSkills, setShowSkills] = useState(false);

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamingQuestion, setStreamingQuestion] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [streamingApprovals, setStreamingApprovals] = useState<Approval[]>([]);
  const [activeRunId, setActiveRunId] = useState<number>(0);

  const cancelStreamRef = useRef<(() => void) | null>(null);
  const streamBufRef = useRef('');
  const streamFlushRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const clearStreamFlush = () => {
    if (streamFlushRef.current !== null) {
      clearTimeout(streamFlushRef.current);
      streamFlushRef.current = null;
    }
    streamBufRef.current = '';
  };

  const loadConversations = async () => {
    try {
      const [convs, sks] = await Promise.all([rpc.listConversations('ask'), rpc.listSkills()]);
      setConversations(convs ?? []);
      setSkills(sks ?? []);
      if (convs && convs.length > 0 && !activeConv) {
        const full = await rpc.getConversation(convs[0].ID);
        setActiveConv(full);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  useEffect(() => {
    void loadConversations();
    return () => {
      cancelStreamRef.current?.();
      clearStreamFlush();
    };
  }, []);

  useEffect(() => {
    if (typeof endRef.current?.scrollIntoView === 'function') {
      // Avoid 60fps smooth-scroll animations during live token streaming.
      endRef.current.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth' });
    }
  }, [activeConv?.Turns?.length, streamingText, streamingApprovals.length, streaming]);

  const startNewChat = async () => {
    const conv = await rpc.newConversation('ask', 0);
    setConversations((prev) => [conv, ...prev]);
    setActiveConv(conv);
    setShowHistory(false);
  };

  const selectConversation = async (id: number) => {
    const full = await rpc.getConversation(id);
    setActiveConv(full);
    setShowHistory(false);
  };

  const deleteConversation = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    await rpc.deleteConversation(id);
    setConversations((prev) => prev.filter((c) => c.ID !== id));
    if (activeConv?.ID === id) setActiveConv(null);
  };

  const sendPrompt = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text || streaming) return;

    let conv = activeConv;
    if (!conv) {
      conv = await rpc.newConversation('ask', 0);
      setConversations((prev) => [conv!, ...prev]);
      setActiveConv(conv);
    }

    setInput('');
    setStreaming(true);
    setStreamingQuestion(text);
    setStreamingText('');
    setStreamingApprovals([]);

    const quoted = witQuotedMessageId ? [witQuotedMessageId] : [];
    clearStreamFlush();

    const flushTokens = () => {
      streamFlushRef.current = null;
      const chunk = streamBufRef.current;
      if (!chunk) return;
      streamBufRef.current = '';
      setStreamingText((prev) => prev + chunk);
    };

    cancelStreamRef.current = rpc.askWit(conv.ID, text, quoted, {
      onMessage: (ev) => {
        if (ev.RunID) setActiveRunId(ev.RunID);
        if (ev.Kind === 'text' && ev.Text) {
          streamBufRef.current += ev.Text;
          if (streamFlushRef.current === null) {
            streamFlushRef.current = setTimeout(flushTokens, 32);
          }
        }
        if (ev.Approvals && ev.Approvals.length > 0) {
          setStreamingApprovals(ev.Approvals);
        }
        if (ev.Kind === 'error' && ev.Err) {
          showToast(ev.Err.Msg || ev.Err.Code || 'AI error', 'error');
        }
      },
      onError: (err) => {
        flushTokens();
        showToast(err.message, 'error');
        setStreaming(false);
      },
      onEnd: async () => {
        flushTokens();
        setStreaming(false);
        setActiveRunId(0);
        clearWitQuotedMessage();
        try {
          const refreshed = await rpc.getConversation(conv!.ID);
          setActiveConv(refreshed);
          setStreamingQuestion('');
          setStreamingText('');
          setStreamingApprovals([]);
        } catch {
          // keep visible streamed text
        }
      },
    });
  };

  const stopStreaming = async () => {
    cancelStreamRef.current?.();
    if (activeRunId) {
      try {
        await rpc.cancelRun(activeRunId);
      } catch {
        // ignore
      }
    }
    setStreaming(false);
  };

  const handleResolveApproval = async (approval: Approval, accept: boolean) => {
    try {
      await rpc.resolveApproval(approval.ID, accept);
      showToast(accept ? t('witApprove') : t('witReject'), 'success');
      if (activeConv) {
        const refreshed = await rpc.getConversation(activeConv.ID);
        setActiveConv(refreshed);
      }
      setStreamingApprovals((prev) =>
        prev.map((a) => (a.ID === approval.ID ? { ...a, State: accept ? 'done' : 'rejected' } : a)),
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const renderApprovalCard = (ap: Approval) => (
    <div key={ap.ID} className="mt-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300">
        <span>{t('witApprovalPending')} · {ap.Tool}</span>
        <span className="uppercase text-[10px]">{ap.State}</span>
      </div>
      <p className="text-xs text-foreground">{ap.Summary}</p>
      <div className="flex flex-wrap items-center gap-2">
        {ap.State === 'pending' && (
          <>
            <button
              type="button"
              onClick={() => void handleResolveApproval(ap, true)}
              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {t('witApprove')}
            </button>
            <button
              type="button"
              onClick={() => void handleResolveApproval(ap, false)}
              className="flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium"
            >
              <XCircle className="w-3.5 h-3.5" />
              {t('witReject')}
            </button>
          </>
        )}
        {ap.DraftID > 0 && (
          <button
            type="button"
            onClick={async () => {
              const all = await rpc.listDrafts(0);
              const found = all.find((d) => d.ID === ap.DraftID);
              openCompose(found ? { draft: found } : { mode: 'new' });
            }}
            className="flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground"
          >
            <FileEdit className="w-3.5 h-3.5" />
            {t('witOpenDraft')}
          </button>
        )}
      </div>
    </div>
  );

  const turns = activeConv?.Turns ?? [];

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Header */}
      <header className="glass-bar shrink-0 border-b border-border px-3 py-2.5 pt-safe">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHistory(true)}
              className="rounded-xl p-2 hover:bg-muted"
              aria-label={t('witHistory')}
            >
              <History className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-brand" />
              <h1 className="text-base font-semibold">{activeConv?.Title || t('witTitle')}</h1>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowSkills((v) => !v)}
              className="rounded-xl p-2 text-muted-foreground hover:bg-muted"
              aria-label={t('witSkills')}
            >
              <Wand2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => void startNewChat()}
              className="rounded-xl p-2 text-brand hover:bg-muted"
              aria-label={t('witNewChat')}
            >
              <MessageSquarePlus className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Optional Skills Picker */}
        {showSkills && skills.length > 0 && (
          <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto pb-1">
            {skills.map((s) => (
              <button
                key={s.Name}
                type="button"
                onClick={() => {
                  setShowSkills(false);
                  void sendPrompt(`/${s.Name}: ${s.Description}`);
                }}
                className="shrink-0 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted"
              >
                {s.DisplayName || s.Name}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {turns.length === 0 && !streaming && (
          <div className="flex flex-col items-center justify-center py-10 text-center space-y-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand/12 text-brand">
              <Sparkles className="w-7 h-7" />
            </div>
            <p className="max-w-xs text-sm text-muted-foreground">{t('witEmptyHint')}</p>
            <div className="w-full max-w-sm space-y-2">
              {[t('witPrompt1'), t('witPrompt2'), t('witPrompt3')].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendPrompt(prompt)}
                  className="w-full rounded-2xl border border-border bg-card px-4 py-3 text-left text-xs font-medium hover:bg-muted"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn) => (
          <div key={turn.ID} className="space-y-3">
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-brand px-3.5 py-2.5 text-sm text-brand-foreground">
                {turn.Question}
              </div>
            </div>
            <div className="flex justify-start">
              <div className="max-w-[90%] rounded-2xl rounded-tl-sm border border-border bg-card px-3.5 py-3 text-sm leading-relaxed">
                <div className="whitespace-pre-wrap">{turn.Text}</div>
                {turn.Approvals?.map(renderApprovalCard)}
              </div>
            </div>
          </div>
        ))}

        {streaming && (
          <div className="space-y-3">
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-brand px-3.5 py-2.5 text-sm text-brand-foreground">
                {streamingQuestion}
              </div>
            </div>
            <div className="flex justify-start">
              <div className="max-w-[90%] rounded-2xl rounded-tl-sm border border-border bg-card px-3.5 py-3 text-sm leading-relaxed">
                {streamingText ? (
                  <div className="whitespace-pre-wrap">{streamingText}</div>
                ) : (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {t('witThinking')}
                  </div>
                )}
                {streamingApprovals.map(renderApprovalCard)}
              </div>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Quoted mail badge + Composer */}
      <div className="shrink-0 border-t border-border bg-card p-3 space-y-2">
        {witQuotedMessageId && (
          <div className="flex items-center justify-between rounded-xl bg-brand/10 px-3 py-1.5 text-xs text-brand">
            <span>
              {t('witQuotedMail')} #{witQuotedMessageId}
            </span>
            <button type="button" onClick={clearWitQuotedMessage}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('witInputPlaceholder')}
            className="flex-1 rounded-2xl border border-border bg-surface px-3.5 py-2.5 text-sm outline-none focus:border-brand"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => void stopStreaming()}
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-destructive text-destructive-foreground"
              aria-label={t('witStop')}
            >
              <Square className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand text-brand-foreground disabled:opacity-40"
              aria-label={t('send')}
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </form>
      </div>

      {/* History Drawer */}
      {showHistory && (
        <div className="fixed inset-0 z-50 flex bg-black/45" onClick={() => setShowHistory(false)}>
          <div
            className="flex h-full w-[80vw] max-w-[300px] flex-col bg-card pt-safe pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold">{t('witHistory')}</h2>
              <button type="button" onClick={() => setShowHistory(false)} className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {conversations.map((c) => (
                <div
                  key={c.ID}
                  onClick={() => void selectConversation(c.ID)}
                  className={`flex cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-sm ${
                    activeConv?.ID === c.ID ? 'bg-brand/12 font-semibold text-brand' : 'hover:bg-muted'
                  }`}
                >
                  <span className="truncate">{c.Title || `Chat #${c.ID}`}</span>
                  <button
                    type="button"
                    onClick={(e) => void deleteConversation(c.ID, e)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
