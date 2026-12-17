import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { mobileBridge } from '../../lib/bridge';
import { rpc } from '../../lib/rpc';
import { useApp } from '../../state/AppContext';
import { AccountAvatar } from '../AccountAvatar';
import type { AccountImportPreview, CheckReport } from '../../types/godwit';

export const AccountsSettings: React.FC = () => {
  const { accounts, refreshMetadata, showToast, t } = useApp();

  const [showAddForm, setShowAddForm] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [provider, setProvider] = useState('other');
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState(993);
  const [imapSec, setImapSec] = useState('tls');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSec, setSmtpSec] = useState('tls');

  const [detecting, setDetecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkReport, setCheckReport] = useState<CheckReport | null>(null);
  const [saving, setSaving] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<string | null>(null);

  const [importPreview, setImportPreview] = useState<{ b64: string; preview: AccountImportPreview } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleDetectProvider = async () => {
    if (!email.trim()) return;
    setDetecting(true);
    try {
      const [prov] = await rpc.detectProvider(email.trim());
      if (prov) {
        setProvider(prov.ID || 'other');
        const imap = prov.Entries?.find((e) => e.Protocol === 'imap');
        const smtp = prov.Entries?.find((e) => e.Protocol === 'smtp');
        if (imap) {
          setImapHost(imap.Host);
          setImapPort(imap.Port || 993);
          setImapSec(imap.Security || 'tls');
        }
        if (smtp) {
          setSmtpHost(smtp.Host);
          setSmtpPort(smtp.Port || 465);
          setSmtpSec(smtp.Security || 'tls');
        }
        if (!username) setUsername(email.trim());
        showToast(t('providerDetected', { name: prov.Name }), 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setDetecting(false);
    }
  };

  const buildInput = () => ({
    Email: email.trim(),
    Name: name.trim() || email.split('@')[0],
    Username: username.trim() || email.trim(),
    Password: password,
    Provider: provider,
    Receiving: { Protocol: 'imap', Host: imapHost.trim(), Port: Number(imapPort), Security: imapSec },
    Sending: { Protocol: 'smtp', Host: smtpHost.trim(), Port: Number(smtpPort), Security: smtpSec },
  });

  const handleCheck = async () => {
    setChecking(true);
    setCheckReport(null);
    try {
      const report = await rpc.checkAccount(buildInput());
      setCheckReport(report);
      const allOk = report.Steps?.every((s) => s.OK || s.Skipped);
      if (allOk) showToast(t('connectionOk'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setChecking(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await rpc.addAccount(buildInput());
      await refreshMetadata();
      setShowAddForm(false);
      setEmail('');
      setName('');
      setUsername('');
      setPassword('');
      setCheckReport(null);
      showToast(t('save'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleOAuthSignIn = async (providerId: 'gmail' | 'outlook') => {
    setOauthBusy(providerId);
    try {
      const [flowId, authUrl] = await rpc.beginOAuth(providerId, '', {});
      const awaitPromise = rpc.awaitOAuth(flowId);
      await mobileBridge.startOAuth({ authUrl, callbackScheme: 'godwit' });
      const signedEmail = await awaitPromise;
      const [prov] = await rpc.detectProvider(signedEmail);
      const imap = prov?.Entries?.find((e) => e.Protocol === 'imap') ?? {
        Protocol: 'imap',
        Host: providerId === 'gmail' ? 'imap.gmail.com' : 'outlook.office365.com',
        Port: 993,
        Security: 'tls',
      };
      const smtp = prov?.Entries?.find((e) => e.Protocol === 'smtp') ?? {
        Protocol: 'smtp',
        Host: providerId === 'gmail' ? 'smtp.gmail.com' : 'smtp.office365.com',
        Port: providerId === 'gmail' ? 465 : 587,
        Security: providerId === 'gmail' ? 'tls' : 'starttls',
      };
      await rpc.addAccount({
        Email: signedEmail,
        Name: signedEmail.split('@')[0],
        Username: signedEmail,
        Provider: providerId,
        OAuthFlowID: flowId,
        Receiving: { ...imap, Auth: 'oauth' },
        Sending: { ...smtp, Auth: 'oauth' },
      });
      await refreshMetadata();
      showToast(`${signedEmail} connected`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setOauthBusy(null);
    }
  };

  const handleReorder = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= accounts.length) return;
    const ids = accounts.map((a) => a.ID);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await rpc.reorderAccounts(ids);
    await refreshMetadata();
  };

  const handleExport = async () => {
    try {
      const b64 = await rpc.exportAccounts();
      const jsonText = decodeURIComponent(escape(atob(b64)));
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `godwit-accounts-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(t('exportAccounts'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const b64 = btoa(unescape(encodeURIComponent(text)));
      const preview = await rpc.previewAccountImport(b64);
      setImportPreview({ b64, preview });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      e.target.value = '';
    }
  };

  const confirmImport = async () => {
    if (!importPreview) return;
    try {
      const res = await rpc.importAccounts(importPreview.b64);
      showToast(
        t('importSuccess', {
          imported: res.imported?.length ?? 0,
          skipped: res.skipped?.length ?? 0,
        }),
        'success',
      );
      setImportPreview(null);
      await refreshMetadata();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <div className="space-y-5 p-4 pb-10">
      {/* Existing Accounts */}
      <section className="space-y-2">
        {accounts.map((acc, idx) => (
          <div key={acc.ID} className="rounded-2xl border border-border bg-card p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <AccountAvatar account={acc} sizeClass="h-8 w-8 text-xs mt-0.5" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold">{acc.Name || acc.Email}</span>
                    {acc.IsDefault && (
                      <span className="rounded-md bg-brand/15 px-1.5 py-0.5 text-[10px] font-semibold text-brand">
                        {t('defaultBadge')}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{acc.Email}</div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="uppercase">{acc.Provider || 'IMAP'}</span>
                    <span>·</span>
                    <span className={acc.Status === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'}>
                      {acc.Status === 'ok'
                        ? t('accountStatusOk')
                        : acc.Status === 'reauth_required'
                          ? t('accountStatusReauth')
                          : t('accountStatusError')}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleReorder(idx, -1)}
                  disabled={idx === 0}
                  className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-30"
                  aria-label={t('moveUp')}
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleReorder(idx, 1)}
                  disabled={idx === accounts.length - 1}
                  className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-30"
                  aria-label={t('moveDown')}
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                {!acc.IsDefault && (
                  <button
                    type="button"
                    onClick={async () => {
                      await rpc.updateAccount(acc.ID, { IsDefault: true });
                      await refreshMetadata();
                    }}
                    className="rounded-lg p-1.5 text-muted-foreground hover:text-amber-500"
                    title={t('setDefault')}
                  >
                    <Star className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await rpc.removeAccount(acc.ID);
                    await refreshMetadata();
                  }}
                  className="rounded-lg p-1.5 text-muted-foreground hover:text-destructive"
                  aria-label={t('delete')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </section>

      {/* OAuth Browser Sign-In */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('oauthSignIn')}
        </h3>
        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={() => void handleOAuthSignIn('gmail')}
            disabled={oauthBusy !== null}
            className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface py-2.5 text-sm font-medium hover:bg-muted disabled:opacity-50"
          >
            {oauthBusy === 'gmail' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4 text-red-500" />}
            {t('signInGmail')}
          </button>
          <button
            type="button"
            onClick={() => void handleOAuthSignIn('outlook')}
            disabled={oauthBusy !== null}
            className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface py-2.5 text-sm font-medium hover:bg-muted disabled:opacity-50"
          >
            {oauthBusy === 'outlook' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4 text-blue-500" />}
            {t('signInOutlook')}
          </button>
        </div>
      </section>

      {/* Manual IMAP / SMTP */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('manualImapSmtp')}
          </h3>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="flex items-center gap-1 rounded-lg bg-brand/12 px-2.5 py-1 text-xs font-semibold text-brand"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('addAccount')}
          </button>
        </div>

        {showAddForm && (
          <form onSubmit={handleAddAccount} className="space-y-3 pt-1">
            <div className="flex gap-2">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('emailAddress')}
                className="flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => void handleDetectProvider()}
                disabled={detecting || !email.trim()}
                className="flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs font-medium hover:bg-muted"
              >
                {detecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                {t('detectProvider')}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('displayName')}
                className="rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t('username')}
                className="rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>

            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('password')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />

            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={imapHost}
                onChange={(e) => setImapHost(e.target.value)}
                placeholder={t('imapHost')}
                className="col-span-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={imapPort}
                onChange={(e) => setImapPort(Number(e.target.value))}
                placeholder={t('imapPort')}
                className="rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder={t('smtpHost')}
                className="col-span-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={smtpPort}
                onChange={(e) => setSmtpPort(Number(e.target.value))}
                placeholder={t('smtpPort')}
                className="rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>

            {checkReport && (
              <div className="rounded-xl bg-surface p-2.5 text-xs space-y-1">
                {checkReport.Steps?.map((step) => (
                  <div key={step.Name} className="flex items-center justify-between">
                    <span className="uppercase font-medium">{step.Name}</span>
                    <span className={step.OK ? 'text-emerald-600' : 'text-destructive'}>
                      {step.OK ? 'OK' : step.Detail || 'Failed'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCheck()}
                disabled={checking || !email || !imapHost}
                className="flex-1 rounded-xl border border-border py-2.5 text-xs font-semibold hover:bg-muted"
              >
                {checking ? t('loading') : t('testConnection')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-brand py-2.5 text-xs font-semibold text-brand-foreground"
              >
                {saving ? t('loading') : t('save')}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Import / Export Accounts JSON */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('importExportTitle')}
        </h3>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface py-2.5 text-xs font-semibold hover:bg-muted"
          >
            <Download className="w-4 h-4" />
            {t('exportAccounts')}
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface py-2.5 text-xs font-semibold hover:bg-muted"
          >
            <Upload className="w-4 h-4" />
            {t('importAccounts')}
          </button>
          <input ref={importInputRef} type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
        </div>

        {importPreview && (
          <div className="rounded-xl border border-brand/30 bg-brand/5 p-3 space-y-2">
            <div className="text-xs font-semibold">
              {t('importPreviewTitle', { n: importPreview.preview.accounts?.length ?? 0 })}
            </div>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {importPreview.preview.accounts?.map((a) => (
                <li key={a.email} className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-brand" />
                  <span>{a.email}</span>
                  {a.exists && <span className="text-amber-600">(exists)</span>}
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="flex-1 rounded-lg border border-border py-1.5 text-xs"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={() => void confirmImport()}
                className="flex-1 rounded-lg bg-brand py-1.5 text-xs font-semibold text-brand-foreground"
              >
                {t('confirm')}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
