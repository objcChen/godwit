import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Plus, Shield, Trash2 } from 'lucide-react';
import { rpc } from '../../lib/rpc';
import { useApp } from '../../state/AppContext';
import type { MaskCategories, ModelService, TranslatorInfo } from '../../types/godwit';

export const AISettings: React.FC = () => {
  const { settings, updateSettings, showToast, t } = useApp();

  const [services, setServices] = useState<ModelService[]>([]);
  const [translators, setTranslators] = useState<TranslatorInfo[]>([]);
  const [showAdd, setShowAdd] = useState(false);

  const [name, setName] = useState('');
  const [kind, setKind] = useState('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [modelsText, setModelsText] = useState('gpt-4.1, gpt-4.1-mini');
  const [judgeFormat, setJudgeFormat] = useState('');
  const [judgeModel, setJudgeModel] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  const [customWords, setCustomWords] = useState((settings?.MaskWords ?? []).join(', '));
  const [allowWords, setAllowWords] = useState((settings?.MaskAllow ?? []).join(', '));

  const loadData = async () => {
    const [svcs, trans] = await Promise.all([rpc.listModelServices(), rpc.listTranslators()]);
    setServices(svcs ?? []);
    setTranslators(trans ?? []);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const allModelRefs = services.flatMap((s) => (s.Models ?? []).map((m) => `${s.Slug}/${m}`));

  const buildServiceInput = () => ({
    Name: name.trim(),
    Kind: kind,
    BaseURL: baseUrl.trim(),
    APIKey: apiKey.trim() || undefined,
    Models: modelsText
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    Provider: 'other',
    JudgeFormat: judgeFormat,
    JudgeModel: judgeModel.trim(),
  });

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const check = await rpc.checkModelService(0, buildServiceInput());
      setTestResult(`OK · ${check.Endpoint} (${check.Models?.length ?? 0} models)`);
      if (check.Models?.length) {
        setModelsText(check.Models.join(', '));
      }
      showToast(t('connectionOk'), 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTestResult(msg);
      showToast(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await rpc.addModelService(buildServiceInput());
      await loadData();
      setShowAdd(false);
      setName('');
      setApiKey('');
      setTestResult(null);
      showToast(t('save'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const toggleMaskCat = async (key: keyof MaskCategories) => {
    const cats = settings?.MaskCategories ?? {};
    const cur = cats[key]?.Enabled ?? false;
    await updateSettings({
      MaskCategories: {
        ...cats,
        [key]: { Enabled: !cur, Action: !cur ? 'mask' : 'off' },
      },
    });
  };

  return (
    <div className="space-y-5 p-4 pb-10">
      {/* Model Services */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('modelServices')}
          </h3>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="flex items-center gap-1 rounded-lg bg-brand/12 px-2.5 py-1 text-xs font-semibold text-brand"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('addModelService')}
          </button>
        </div>

        {services.map((svc) => (
          <div key={svc.ID} className="rounded-2xl border border-border bg-card p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">{svc.Name}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">{svc.Kind || 'judge'}</span>
                </div>
                <div className="truncate text-xs text-muted-foreground">{svc.BaseURL}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {(svc.Models ?? []).map((m) => (
                    <span key={m} className="rounded-md bg-brand/10 px-1.5 py-0.5 text-[11px] text-brand">
                      {m}
                    </span>
                  ))}
                </div>
              </div>
              {!svc.ManagedBy && (
                <button
                  type="button"
                  onClick={async () => {
                    await rpc.removeModelService(svc.ID);
                    await loadData();
                  }}
                  className="rounded-lg p-1.5 text-muted-foreground hover:text-destructive"
                  aria-label={t('delete')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}

        {showAdd && (
          <form onSubmit={handleSaveService} className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('serviceName')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              aria-label={t('serviceFormat')}
            >
              <option value="openai">OpenAI Chat Completions</option>
              <option value="responses">OpenAI Responses API</option>
              <option value="anthropic">Anthropic Messages</option>
            </select>
            <input
              type="url"
              required
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={t('baseUrl')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={t('apiKey')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={modelsText}
              onChange={(e) => setModelsText(e.target.value)}
              placeholder={t('modelsList')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={judgeFormat}
                onChange={(e) => setJudgeFormat(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
              >
                <option value="">{t('judgeFormat')}: Off</option>
                <option value="decisions">TypeSafe Decisions</option>
                <option value="system_one">System One</option>
              </select>
              <input
                type="text"
                value={judgeModel}
                onChange={(e) => setJudgeModel(e.target.value)}
                placeholder={t('judgeModel')}
                className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
              />
            </div>

            {testResult && (
              <div className="flex items-center gap-1.5 rounded-xl bg-surface px-3 py-2 text-xs">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                <span className="truncate">{testResult}</span>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testing || !baseUrl}
                className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-border py-2 text-xs font-semibold hover:bg-muted"
              >
                {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('testService')}
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-brand py-2 text-xs font-semibold text-brand-foreground"
              >
                {t('save')}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Default Model, Small Model, Judge & Translator */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">{t('defaultModel')}</label>
          <select
            value={settings?.DefaultModel || ''}
            onChange={(e) => void updateSettings({ DefaultModel: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          >
            <option value="">—</option>
            {allModelRefs.map((ref) => (
              <option key={ref} value={ref}>
                {ref}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">{t('smallModel')}</label>
          <select
            value={settings?.SmallModel || ''}
            onChange={(e) => void updateSettings({ SmallModel: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          >
            <option value="">—</option>
            {allModelRefs.map((ref) => (
              <option key={ref} value={ref}>
                {ref}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">{t('judgeService')}</label>
          <select
            value={settings?.JudgeService || ''}
            onChange={(e) => void updateSettings({ JudgeService: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          >
            <option value="">{t('defaultModel')}</option>
            {services.map((s) => (
              <option key={s.ID} value={s.Slug}>
                {s.Name} ({s.Slug})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">{t('translator')}</label>
          <select
            value={settings?.Translator || ''}
            onChange={(e) => void updateSettings({ Translator: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
          >
            <option value="">{t('translatorModel')}</option>
            {translators
              .filter((tr) => tr.ID)
              .map((tr) => (
                <option key={tr.ID} value={tr.ID}>
                  {tr.Name}
                </option>
              ))}
          </select>
        </div>
      </section>

      {/* Privacy Masking */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-500" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('privacyMasking')}
          </h3>
        </div>

        <label className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium">{t('maskingEnabled')}</div>
            <div className="text-xs text-muted-foreground">{t('maskingHelp')}</div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(settings?.Masking)}
            onChange={(e) => void updateSettings({ Masking: e.target.checked })}
            className="h-5 w-5 accent-brand"
          />
        </label>

        {settings?.Masking && (
          <>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {(
                [
                  ['Secrets', t('maskCatSecrets')],
                  ['IDs', t('maskCatIDs')],
                  ['Codes', t('maskCatCodes')],
                  ['Phones', t('maskCatPhones')],
                  ['Emails', t('maskCatEmails')],
                  ['Names', t('maskCatNames')],
                ] as const
              ).map(([catKey, label]) => (
                <label
                  key={catKey}
                  className="flex items-center justify-between rounded-xl border border-border bg-surface px-3 py-2 text-xs"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.MaskCategories?.[catKey]?.Enabled)}
                    onChange={() => void toggleMaskCat(catKey)}
                    className="h-4 w-4 accent-brand"
                  />
                </label>
              ))}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">{t('maskCustomWords')}</label>
              <input
                type="text"
                value={customWords}
                onChange={(e) => setCustomWords(e.target.value)}
                onBlur={() =>
                  void updateSettings({
                    MaskWords: customWords
                      .split(',')
                      .map((w) => w.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">{t('maskAllowList')}</label>
              <input
                type="text"
                value={allowWords}
                onChange={(e) => setAllowWords(e.target.value)}
                onBlur={() =>
                  void updateSettings({
                    MaskAllow: allowWords
                      .split(',')
                      .map((w) => w.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs"
              />
            </div>
          </>
        )}
      </section>
    </div>
  );
};
