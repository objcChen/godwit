import React, { useEffect, useState } from 'react';
import { Bell, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { mobileBridge } from '../../lib/bridge';
import { formatBytes } from '../../lib/format';
import { rpc } from '../../lib/rpc';
import { useApp } from '../../state/AppContext';
import type { Signature } from '../../types/godwit';

export const GeneralSettings: React.FC = () => {
  const { settings, updateSettings, showToast, t } = useApp();

  const [cacheBytes, setCacheBytes] = useState<number>(0);
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [newSigName, setNewSigName] = useState('');
  const [newSigHtml, setNewSigHtml] = useState('');

  const [bgSyncEnabled, setBgSyncEnabled] = useState(() => mobileBridge.getBackgroundSyncConfig().enabled);
  const [bgInterval, setBgInterval] = useState(() => mobileBridge.getBackgroundSyncConfig().intervalMinutes);
  const [proxyUrl, setProxyUrl] = useState(settings?.ProxyURL ?? '');

  const loadExtras = async () => {
    const [sz, sigs] = await Promise.all([rpc.imageCacheSize(), rpc.listSignatures()]);
    setCacheBytes(sz ?? 0);
    setSignatures(sigs ?? []);
  };

  useEffect(() => {
    void loadExtras();
  }, []);

  const handleUpdateBgSync = async (enabled: boolean, intervalMinutes: number) => {
    setBgSyncEnabled(enabled);
    setBgInterval(intervalMinutes);
    try {
      await mobileBridge.configureBackgroundSync({ enabled, intervalMinutes });
      showToast(t('save'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleRequestNotif = async () => {
    const res = await mobileBridge.requestNotificationPermission();
    showToast(res.granted ? t('notifGranted') : t('notifDenied'), res.granted ? 'success' : 'error');
  };

  const handleTestBgSync = async () => {
    try {
      const res = await mobileBridge.syncNow();
      showToast(t('syncedCount', { n: res.newMessages }), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleAddSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSigName.trim()) return;
    const created = await rpc.createSignature(newSigName.trim());
    if (newSigHtml.trim()) {
      await rpc.updateSignature(created.ID, { HTML: newSigHtml });
    }
    setNewSigName('');
    setNewSigHtml('');
    await loadExtras();
    showToast(t('save'), 'success');
  };

  return (
    <div className="space-y-5 p-4 pb-10">
      {/* Appearance & Language */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('appearance')}
        </h3>

        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">{t('themeLabel')}</label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['system', t('themeSystem')],
                ['light', t('themeLight')],
                ['dark', t('themeDark')],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => void updateSettings({ Theme: val })}
                className={`rounded-xl border py-2 text-xs font-semibold transition ${
                  (settings?.Theme || 'system') === val
                    ? 'border-brand bg-brand/12 text-brand'
                    : 'border-border bg-surface text-muted-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">{t('uiLanguage')}</label>
            <select
              value={settings?.UILanguage || 'zh-Hans'}
              onChange={(e) => void updateSettings({ UILanguage: e.target.value })}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            >
              <option value="zh-Hans">简体中文</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">{t('readingLanguage')}</label>
            <select
              value={settings?.ReadingLanguage || 'zh-Hans'}
              onChange={(e) => void updateSettings({ ReadingLanguage: e.target.value })}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            >
              <option value="zh-Hans">简体中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
            </select>
          </div>
        </div>
      </section>

      {/* Background Sync & Notifications */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('syncAndNotifications')}
        </h3>

        <label className="flex items-center justify-between text-sm">
          <span>{t('enableBackgroundSync')}</span>
          <input
            type="checkbox"
            checked={bgSyncEnabled}
            onChange={(e) => void handleUpdateBgSync(e.target.checked, bgInterval)}
            className="h-5 w-5 accent-brand"
          />
        </label>

        {bgSyncEnabled && (
          <div className="flex items-center justify-between text-sm">
            <span className="text-xs text-muted-foreground">{t('syncInterval')}</span>
            <select
              value={bgInterval}
              onChange={(e) => void handleUpdateBgSync(bgSyncEnabled, Number(e.target.value))}
              className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs"
            >
              {[15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {t('minutesUnit', { n: m })}
                </option>
              ))}
            </select>
          </div>
        )}

        <label className="flex items-center justify-between text-sm">
          <span>{t('notifyNewMail')}</span>
          <input
            type="checkbox"
            checked={Boolean(settings?.NotifyNewMail)}
            onChange={(e) => void updateSettings({ NotifyNewMail: e.target.checked })}
            className="h-5 w-5 accent-brand"
          />
        </label>

        <label className="flex items-center justify-between text-sm">
          <span>{t('notifyPreview')}</span>
          <input
            type="checkbox"
            checked={Boolean(settings?.NotifyPreview)}
            onChange={(e) => void updateSettings({ NotifyPreview: e.target.checked })}
            className="h-5 w-5 accent-brand"
          />
        </label>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => void handleRequestNotif()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface py-2 text-xs font-semibold hover:bg-muted"
          >
            <Bell className="w-3.5 h-3.5" />
            {t('requestNotifPerm')}
          </button>
          <button
            type="button"
            onClick={() => void handleTestBgSync()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface py-2 text-xs font-semibold hover:bg-muted"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t('testBackgroundSync')}
          </button>
        </div>
      </section>

      {/* Remote Images & Cache */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('imagesAndPrivacy')}
        </h3>

        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">{t('remoteImagesPolicy')}</label>
          <select
            value={settings?.RemoteImages || 'auto'}
            onChange={(e) => void updateSettings({ RemoteImages: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          >
            <option value="auto">{t('remoteImagesAuto')}</option>
            <option value="trusted">{t('remoteImagesTrusted')}</option>
            <option value="ask">{t('remoteImagesAsk')}</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">{t('imageRetention')}</span>
          <input
            type="number"
            min={0}
            value={settings?.ImageRetentionDays ?? 30}
            onChange={(e) => void updateSettings({ ImageRetentionDays: Number(e.target.value) })}
            className="w-20 rounded-xl border border-border bg-surface px-2.5 py-1.5 text-right text-xs"
          />
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-border">
          <span className="text-xs text-muted-foreground">
            {t('imageCacheSize', { size: formatBytes(cacheBytes) })}
          </span>
          <button
            type="button"
            onClick={async () => {
              await rpc.clearImageCache();
              setCacheBytes(0);
              showToast(t('clearImageCache'), 'success');
            }}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
          >
            {t('clearImageCache')}
          </button>
        </div>
      </section>

      {/* Network Proxy */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('networkProxy')}
        </h3>
        <select
          value={settings?.ProxyMode || 'system'}
          onChange={(e) => void updateSettings({ ProxyMode: e.target.value })}
          className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          aria-label={t('proxyMode')}
        >
          <option value="system">{t('proxySystem')}</option>
          <option value="custom">{t('proxyCustom')}</option>
          <option value="off">{t('proxyOff')}</option>
        </select>

        {settings?.ProxyMode === 'custom' && (
          <input
            type="url"
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            onBlur={() => void updateSettings({ ProxyURL: proxyUrl.trim() })}
            placeholder={t('proxyUrl')}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          />
        )}
      </section>

      {/* Signatures */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('signaturesTitle')}
        </h3>
        <div className="space-y-2">
          {signatures.map((sig) => (
            <div key={sig.ID} className="flex items-start justify-between gap-2 rounded-xl border border-border bg-surface p-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold">{sig.Name}</div>
                <div className="mt-1 truncate text-xs text-muted-foreground">{sig.HTML}</div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await rpc.deleteSignature(sig.ID);
                  await loadExtras();
                }}
                className="p-1 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddSignature} className="space-y-2 pt-2 border-t border-border">
          <input
            type="text"
            required
            value={newSigName}
            onChange={(e) => setNewSigName(e.target.value)}
            placeholder={t('signatureName')}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          />
          <textarea
            rows={3}
            value={newSigHtml}
            onChange={(e) => setNewSigHtml(e.target.value)}
            placeholder={t('signatureHtml')}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-1 rounded-xl bg-brand py-2 text-xs font-semibold text-brand-foreground"
          >
            <Plus className="w-4 h-4" />
            {t('addSignature')}
          </button>
        </form>
      </section>
    </div>
  );
};
