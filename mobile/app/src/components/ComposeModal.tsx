import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  CalendarClock,
  ChevronDown,
  Italic,
  List,
  Loader2,
  Paperclip,
  Send,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import { formatBytes } from '../lib/format';
import { rpc } from '../lib/rpc';
import { useSwipeBack } from '../lib/useSwipeBack';
import { useApp } from '../state/AppContext';
import type { ContactCompletion, Draft, Identity, Signature } from '../types/godwit';

interface RecipientChipsProps {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
}

const RecipientChips: React.FC<RecipientChipsProps> = ({ label, values, onChange, placeholder }) => {
  const [input, setInput] = useState('');
  const [suggestions, setSuggestions] = useState<ContactCompletion[]>([]);

  useEffect(() => {
    if (!input.trim()) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await rpc.completeContacts(input.trim(), 6);
        setSuggestions(res ?? []);
      } catch {
        setSuggestions([]);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [input]);

  const addAddress = (raw: string) => {
    const addr = raw.trim().replace(/,+$/, '');
    if (addr && !values.includes(addr)) {
      onChange([...values, addr]);
    }
    setInput('');
    setSuggestions([]);
  };

  return (
    <div className="relative border-b border-border px-4 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-muted-foreground">{label}</span>
        {values.map((addr) => (
          <span
            key={addr}
            className="inline-flex items-center gap-1 rounded-full bg-brand/12 px-2.5 py-0.5 text-xs font-medium text-brand"
          >
            <span className="max-w-[180px] truncate">{addr}</span>
            <button
              type="button"
              onClick={() => onChange(values.filter((v) => v !== addr))}
              aria-label={`Remove ${addr}`}
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <input
          type="email"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
              if (input.trim()) {
                e.preventDefault();
                addAddress(input);
              }
            } else if (e.key === 'Backspace' && !input && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => {
            if (input.trim()) addAddress(input);
          }}
          placeholder={values.length === 0 ? placeholder : ''}
          className="min-w-[140px] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>

      {suggestions.length > 0 && (
        <div className="absolute left-4 right-4 top-full z-20 mt-1 overflow-hidden rounded-xl border border-border bg-popover shadow-lg">
          {suggestions.map((c) => (
            <button
              key={c.Address}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                addAddress(c.Name ? `${c.Name} <${c.Address}>` : c.Address);
              }}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-muted"
            >
              <span className="font-medium">{c.Name || c.Address}</span>
              <span className="text-muted-foreground">{c.Address}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const ComposeModal: React.FC = () => {
  const { composeRequest, closeCompose, accounts, refreshMetadata, refreshThreads, showToast, t } = useApp();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [accountId, setAccountId] = useState<number>(accounts[0]?.ID ?? 1);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [identityId, setIdentityId] = useState<number>(0);
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [selectedSigId, setSelectedSigId] = useState<number>(0);

  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [html, setHtml] = useState('');

  const [savingStatus, setSavingStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [scheduleAt, setScheduleAt] = useState(() => {
    const dt = new Date(Date.now() + 3600_000);
    return dt.toISOString().slice(0, 16);
  });

  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const swipeBack = useSwipeBack({
    onBack: closeCompose,
    enabled: Boolean(composeRequest) && !showSchedule,
  });

  // Initialize draft when composeRequest opens
  useEffect(() => {
    if (!composeRequest) return;
    let cancelled = false;

    const init = async () => {
      try {
        const sigs = await rpc.listSignatures();
        if (!cancelled) setSignatures(sigs ?? []);

        let d: Draft;
        if (composeRequest.draft) {
          d = composeRequest.draft;
        } else {
          const aid = composeRequest.accountId || accounts.find((a) => a.IsDefault)?.ID || accounts[0]?.ID || 1;
          d = await rpc.newDraft(aid, composeRequest.mode || 'new', composeRequest.sourceMessageId || 0);
        }
        if (cancelled) return;
        setDraft(d);
        setAccountId(d.AccountID);
        setIdentityId(d.IdentityID ?? 0);
        setTo(d.To ?? []);
        setCc(d.Cc ?? []);
        setBcc(d.Bcc ?? []);
        if ((d.Cc?.length ?? 0) > 0 || (d.Bcc?.length ?? 0) > 0) setShowCcBcc(true);
        setSubject(d.Subject ?? '');
        setHtml(d.HTML ?? '');
        if (editorRef.current) editorRef.current.innerHTML = d.HTML ?? '';

        const acc = accounts.find((a) => a.ID === d.AccountID);
        setSelectedSigId(acc?.SignatureID ?? 0);

        const idents = await rpc.listIdentities(d.AccountID);
        if (!cancelled) setIdentities(idents ?? []);
      } catch (err) {
        if (!cancelled) showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [composeRequest]);

  // Autosave draft after edits
  useEffect(() => {
    if (!draft) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      setSavingStatus('saving');
      try {
        const saved = await rpc.saveDraft({
          ...draft,
          AccountID: accountId,
          IdentityID: identityId,
          To: to,
          Cc: cc,
          Bcc: bcc,
          Subject: subject,
          HTML: html,
        });
        if (!cancelled) {
          setDraft(saved);
          setSavingStatus('saved');
        }
      } catch {
        if (!cancelled) {
          setSavingStatus('idle');
        }
      }
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [to, cc, bcc, subject, html, accountId, identityId]);

  if (!composeRequest) return null;

  const execFormat = (cmd: string) => {
    document.execCommand(cmd, false);
    if (editorRef.current) setHtml(editorRef.current.innerHTML);
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !draft) return;
    setUploading(true);
    try {
      const staged = await rpc.uploadFile(file);
      const att = await rpc.addAttachment(draft.ID, staged.path, false);
      setDraft((prev) =>
        prev
          ? { ...prev, Attachments: [...(prev.Attachments ?? []), att], Revision: prev.Revision + 1 }
          : prev,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveAttachment = async (attId: number) => {
    if (!draft) return;
    await rpc.removeAttachment(draft.ID, attId);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            Attachments: (prev.Attachments ?? []).filter((a) => a.ID !== attId),
            Revision: prev.Revision + 1,
          }
        : prev,
    );
  };

  const buildFinalHtml = () => {
    const sig = signatures.find((s) => s.ID === selectedSigId);
    if (!sig || !sig.HTML) return html;
    return `${html}<br/><div class="godwit-signature">${sig.HTML}</div>`;
  };

  const handleSend = async (scheduledIso?: string) => {
    if (!draft) return;
    if (to.length === 0 && cc.length === 0 && bcc.length === 0) {
      showToast(t('recipientPlaceholder'), 'error');
      return;
    }
    setSending(true);
    try {
      const saved = await rpc.saveDraft({
        ...draft,
        AccountID: accountId,
        IdentityID: identityId,
        To: to,
        Cc: cc,
        Bcc: bcc,
        Subject: subject,
        HTML: buildFinalHtml(),
      });
      if (scheduledIso) {
        await rpc.sendLater(saved.ID, saved.Revision, new Date(scheduledIso).toISOString(), '');
        showToast(t('scheduledSuccess'), 'success');
      } else {
        await rpc.sendDraft(saved.ID);
        showToast(t('sentSuccess'), 'success');
      }
      await refreshMetadata();
      await refreshThreads(false);
      closeCompose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleDiscard = async () => {
    if (draft) {
      try {
        await rpc.deleteDraft(draft.ID);
        await refreshMetadata();
      } catch {
        // ignore
      }
    }
    closeCompose();
  };

  const titleText =
    composeRequest.mode === 'reply' || composeRequest.mode === 'reply_all'
      ? t('replyMessage')
      : composeRequest.mode === 'forward'
        ? t('forwardMessage')
        : t('newMessage');

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-background"
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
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
      {/* Top Bar */}
      <header className="glass-bar shrink-0 border-b border-border pt-safe">
        <div className="flex items-center justify-between px-3 py-2.5">
          <div className="flex items-center gap-2">
            <button type="button" onClick={closeCompose} className="rounded-xl p-2 hover:bg-muted" aria-label={t('close')}>
              <X className="w-5 h-5" />
            </button>
            <div>
              <h2 className="text-base font-semibold leading-tight">{titleText}</h2>
              {savingStatus !== 'idle' && (
                <div className="text-[11px] text-muted-foreground">
                  {savingStatus === 'saving' ? t('draftSaving') : t('draftSaved')}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleDiscard()}
              className="rounded-xl p-2 text-muted-foreground hover:text-destructive"
              aria-label={t('discardDraft')}
            >
              <Trash2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowSchedule(true)}
              disabled={sending}
              className="rounded-xl p-2 text-muted-foreground hover:bg-muted"
              aria-label={t('sendLater')}
              title={t('sendLater')}
            >
              <CalendarClock className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={sending}
              className="flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-brand-foreground shadow-sm disabled:opacity-50"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {t('send')}
            </button>
          </div>
        </div>
      </header>

      {/* Fields */}
      <div className="flex-1 overflow-y-auto">
        {/* From Account & Identity */}
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
          <span className="text-xs font-medium text-muted-foreground">{t('fromLabel')}</span>
          <select
            value={accountId}
            onChange={async (e) => {
              const id = Number(e.target.value);
              setAccountId(id);
              const idents = await rpc.listIdentities(id);
              setIdentities(idents ?? []);
              setIdentityId(0);
            }}
            className="flex-1 bg-transparent text-sm font-medium outline-none"
            aria-label={t('fromLabel')}
          >
            {accounts.map((a) => (
              <option key={a.ID} value={a.ID}>
                {a.Name ? `${a.Name} <${a.Email}>` : a.Email}
              </option>
            ))}
          </select>
          {identities.length > 0 && (
            <select
              value={identityId}
              onChange={(e) => setIdentityId(Number(e.target.value))}
              className="rounded-lg bg-muted px-2 py-1 text-xs outline-none"
            >
              <option value={0}>Primary</option>
              {identities.map((id) => (
                <option key={id.ID} value={id.ID}>
                  {id.Email}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* To + CC/BCC Toggle */}
        <div className="relative">
          <RecipientChips
            label={t('toLabel')}
            values={to}
            onChange={setTo}
            placeholder={t('recipientPlaceholder')}
          />
          {!showCcBcc && (
            <button
              type="button"
              onClick={() => setShowCcBcc(true)}
              className="absolute right-3 top-2.5 flex items-center gap-0.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
            >
              Cc/Bcc <ChevronDown className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {showCcBcc && (
          <>
            <RecipientChips label={t('ccLabel')} values={cc} onChange={setCc} placeholder={t('recipientPlaceholder')} />
            <RecipientChips label={t('bccLabel')} values={bcc} onChange={setBcc} placeholder={t('recipientPlaceholder')} />
          </>
        )}

        {/* Subject */}
        <div className="border-b border-border px-4 py-2.5">
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={t('subjectPlaceholder')}
            className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-muted-foreground"
            aria-label={t('subjectLabel')}
          />
        </div>

        {/* Rich Text Formatting Toolbar & Signature Picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => execFormat('bold')} className="rounded-lg p-1.5 hover:bg-muted" aria-label="Bold">
              <Bold className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => execFormat('italic')} className="rounded-lg p-1.5 hover:bg-muted" aria-label="Italic">
              <Italic className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => execFormat('underline')} className="rounded-lg p-1.5 hover:bg-muted" aria-label="Underline">
              <Underline className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => execFormat('insertUnorderedList')} className="rounded-lg p-1.5 hover:bg-muted" aria-label="List">
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand hover:bg-muted"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />}
              {uploading ? t('uploading') : t('attachFile')}
            </button>
            <input ref={fileInputRef} type="file" onChange={handleAttachFile} className="hidden" />
          </div>

          <select
            value={selectedSigId}
            onChange={(e) => setSelectedSigId(Number(e.target.value))}
            className="rounded-lg bg-card border border-border px-2 py-1 text-xs outline-none"
            aria-label={t('signatureLabel')}
          >
            <option value={0}>{t('noSignature')}</option>
            {signatures.map((s) => (
              <option key={s.ID} value={s.ID}>
                {s.Name}
              </option>
            ))}
          </select>
        </div>

        {/* Attachments chips */}
        {draft?.Attachments && draft.Attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-border px-4 py-2.5">
            {draft.Attachments.map((att) => (
              <div
                key={att.ID}
                className="flex items-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 py-1 text-xs"
              >
                <Paperclip className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="max-w-[160px] truncate font-medium">{att.Filename}</span>
                <span className="text-muted-foreground">{formatBytes(att.Size)}</span>
                <button type="button" onClick={() => void handleRemoveAttachment(att.ID)}>
                  <X className="w-3.5 h-3.5 text-muted-foreground hover:text-destructive" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Body Editor */}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={(e) => setHtml((e.target as HTMLDivElement).innerHTML)}
          data-placeholder={t('bodyPlaceholder')}
          className="min-h-[260px] px-4 py-3 text-sm leading-relaxed outline-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"
        />

        {/* Signature Preview */}
        {selectedSigId > 0 && (
          <div className="mx-4 mb-6 rounded-xl border border-dashed border-border bg-surface p-3 text-xs text-muted-foreground">
            <div className="mb-1 text-[11px] font-semibold uppercase">{t('signatureLabel')}</div>
            <div
              dangerouslySetInnerHTML={{
                __html: signatures.find((s) => s.ID === selectedSigId)?.HTML || '',
              }}
            />
          </div>
        )}
      </div>

      {/* Send Later Dialog */}
      {showSchedule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => setShowSchedule(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-card p-4 shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-semibold">{t('scheduleSendTitle')}</h3>
            <input
              type="datetime-local"
              value={scheduleAt}
              onChange={(e) => setScheduleAt(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSchedule(false)}
                className="rounded-xl px-4 py-2 text-sm text-muted-foreground hover:bg-muted"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSchedule(false);
                  void handleSend(scheduleAt);
                }}
                className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground"
              >
                {t('scheduleConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
