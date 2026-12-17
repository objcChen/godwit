import React, { useEffect, useState } from 'react';
import { Play, Plus, Trash2 } from 'lucide-react';
import { rpc } from '../../lib/rpc';
import { useApp } from '../../state/AppContext';
import type { Rule } from '../../types/godwit';

type SubTab = 'rules' | 'views' | 'labels';

export const RulesViewsLabelsSettings: React.FC = () => {
  const { labels, savedViews, refreshMetadata, showToast, t } = useApp();
  const [tab, setTab] = useState<SubTab>('rules');
  const [rules, setRules] = useState<Rule[]>([]);

  // Rule form
  const [ruleName, setRuleName] = useState('');
  const [ruleTrigger, setRuleTrigger] = useState('incoming');
  const [ruleMatch, setRuleMatch] = useState('any');
  const [ruleField, setRuleField] = useState('subject');
  const [ruleOp, setRuleOp] = useState('contains');
  const [ruleValue, setRuleValue] = useState('');
  const [ruleActionKind, setRuleActionKind] = useState('label');
  const [ruleActionLabel, setRuleActionLabel] = useState('');
  const [ruleBackground, setRuleBackground] = useState(true);

  // View form
  const [viewName, setViewName] = useState('');
  const [viewField, setViewField] = useState('from');
  const [viewValue, setViewValue] = useState('');

  // Label form
  const [labelName, setLabelName] = useState('');
  const [labelColor, setLabelColor] = useState('#3b82f6');
  const [labelDesc, setLabelDesc] = useState('');

  const loadRules = async () => {
    const r = await rpc.rules();
    setRules(r ?? []);
  };

  useEffect(() => {
    void loadRules();
  }, []);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
    await rpc.saveRule({
      ID: 0,
      Enabled: true,
      Background: ruleBackground,
      Doc: {
        version: 1,
        name: ruleName.trim(),
        trigger: ruleTrigger,
        match: ruleMatch,
        conditions: ruleValue.trim()
          ? [{ field: ruleField, op: ruleOp, value: ruleValue.trim() }]
          : [],
        actions: [
          {
            kind: ruleActionKind,
            label: ruleActionKind === 'label' ? ruleActionLabel || labels[0]?.Slug || 'important' : undefined,
          },
        ],
      },
    });
    setRuleName('');
    setRuleValue('');
    await loadRules();
    showToast(t('save'), 'success');
  };

  const handleAddView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewName.trim()) return;
    await rpc.saveView({
      ID: 0,
      Name: viewName.trim(),
      Icon: 'layers',
      Revision: 0,
      Unread: 0,
      Doc: {
        version: 1,
        match: 'any',
        conditions: viewValue.trim()
          ? [{ field: viewField, op: 'contains', value: viewValue.trim() }]
          : [],
        groups: [],
      },
    });
    setViewName('');
    setViewValue('');
    await refreshMetadata();
    showToast(t('save'), 'success');
  };

  const handleAddLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labelName.trim()) return;
    await rpc.createLabel({
      Name: labelName.trim(),
      Color: labelColor,
      Description: labelDesc.trim(),
    });
    setLabelName('');
    setLabelDesc('');
    await refreshMetadata();
    showToast(t('save'), 'success');
  };

  return (
    <div className="space-y-4 p-4 pb-10">
      {/* Segmented Switcher */}
      <div className="grid grid-cols-3 rounded-xl bg-muted p-1 text-xs font-semibold">
        {(
          [
            ['rules', t('tabRules')],
            ['views', t('tabViews')],
            ['labels', t('tabLabels')],
          ] as const
        ).map(([id, text]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-lg py-2 transition ${
              tab === id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'
            }`}
          >
            {text}
          </button>
        ))}
      </div>

      {/* RULES */}
      {tab === 'rules' && (
        <div className="space-y-4">
          <div className="space-y-2">
            {rules.map((r) => (
              <div key={r.ID} className="rounded-2xl border border-border bg-card p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">{r.Doc?.name || `Rule #${r.ID}`}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.Doc?.conditions?.map((c) => `${c.field} ${c.op} "${c.value}"`).join(' · ') || 'All mail'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={r.Enabled}
                    onChange={async (e) => {
                      await rpc.setRuleEnabled(r.ID, e.target.checked);
                      await loadRules();
                    }}
                    className="h-4 w-4 accent-brand"
                  />
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-border text-xs">
                  <button
                    type="button"
                    onClick={async () => {
                      const matched = await rpc.runRuleOnExisting(r.ID);
                      showToast(`${t('runOnExisting')}: ${matched}`, 'success');
                    }}
                    className="flex items-center gap-1 font-medium text-brand"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {t('runOnExisting')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await rpc.deleteRule(r.ID);
                      await loadRules();
                    }}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddRule} className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold uppercase text-muted-foreground">{t('addRule')}</div>
            <input
              type="text"
              required
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder={t('ruleName')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={ruleTrigger}
                onChange={(e) => setRuleTrigger(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
              >
                <option value="incoming">{t('triggerIncoming')}</option>
                <option value="manual">{t('triggerManual')}</option>
              </select>
              <select
                value={ruleMatch}
                onChange={(e) => setRuleMatch(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
              >
                <option value="any">{t('matchAny')}</option>
                <option value="all">{t('matchAll')}</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={ruleField}
                onChange={(e) => setRuleField(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2 py-2 text-xs"
              >
                <option value="subject">Subject</option>
                <option value="from">From</option>
                <option value="to">To</option>
                <option value="body">Body</option>
              </select>
              <select
                value={ruleOp}
                onChange={(e) => setRuleOp(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2 py-2 text-xs"
              >
                <option value="contains">contains</option>
                <option value="equals">equals</option>
              </select>
              <input
                type="text"
                value={ruleValue}
                onChange={(e) => setRuleValue(e.target.value)}
                placeholder={t('ruleConditionVal')}
                className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={ruleActionKind}
                onChange={(e) => setRuleActionKind(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
              >
                <option value="label">Apply Label</option>
                <option value="archive">Archive</option>
                <option value="mark_read">Mark Read</option>
                <option value="star">Star</option>
              </select>
              {ruleActionKind === 'label' && (
                <select
                  value={ruleActionLabel}
                  onChange={(e) => setRuleActionLabel(e.target.value)}
                  className="rounded-xl border border-border bg-surface px-2.5 py-2 text-xs"
                >
                  {labels.map((l) => (
                    <option key={l.ID} value={l.Slug}>
                      {l.Name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={ruleBackground}
                onChange={(e) => setRuleBackground(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              {t('backgroundRule')}
            </label>
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1 rounded-xl bg-brand py-2.5 text-xs font-semibold text-brand-foreground"
            >
              <Plus className="w-4 h-4" />
              {t('addRule')}
            </button>
          </form>
        </div>
      )}

      {/* VIEWS */}
      {tab === 'views' && (
        <div className="space-y-4">
          <div className="space-y-2">
            {savedViews.map((v) => (
              <div key={v.ID} className="flex items-center justify-between rounded-2xl border border-border bg-card p-3.5">
                <div>
                  <div className="text-sm font-semibold">{v.Name}</div>
                  <div className="text-xs text-muted-foreground">
                    {v.Doc?.conditions?.map((c) => `${c.field} ${c.op} "${c.value}"`).join(', ') || 'All'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await rpc.deleteView(v.ID);
                    await refreshMetadata();
                  }}
                  className="p-1.5 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddView} className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold uppercase text-muted-foreground">{t('addView')}</div>
            <input
              type="text"
              required
              value={viewName}
              onChange={(e) => setViewName(e.target.value)}
              placeholder={t('viewName')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={viewField}
                onChange={(e) => setViewField(e.target.value)}
                className="rounded-xl border border-border bg-surface px-2 py-2 text-xs"
              >
                <option value="from">From</option>
                <option value="subject">Subject</option>
                <option value="to">To</option>
              </select>
              <input
                type="text"
                value={viewValue}
                onChange={(e) => setViewValue(e.target.value)}
                placeholder={t('ruleConditionVal')}
                className="col-span-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1 rounded-xl bg-brand py-2.5 text-xs font-semibold text-brand-foreground"
            >
              <Plus className="w-4 h-4" />
              {t('addView')}
            </button>
          </form>
        </div>
      )}

      {/* LABELS */}
      {tab === 'labels' && (
        <div className="space-y-4">
          <div className="space-y-2">
            {labels.map((l) => (
              <div key={l.ID} className="flex items-center justify-between rounded-2xl border border-border bg-card p-3.5">
                <div className="flex items-center gap-3">
                  <span className="h-4 w-4 rounded-full" style={{ backgroundColor: l.Color || '#3b82f6' }} />
                  <div>
                    <div className="text-sm font-semibold">{l.Name}</div>
                    {l.Description && <div className="text-xs text-muted-foreground">{l.Description}</div>}
                  </div>
                </div>
                {!l.Builtin && (
                  <button
                    type="button"
                    onClick={async () => {
                      await rpc.deleteLabel(l.ID);
                      await refreshMetadata();
                    }}
                    className="p-1.5 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={handleAddLabel} className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold uppercase text-muted-foreground">{t('addLabel')}</div>
            <div className="flex gap-2">
              <input
                type="color"
                value={labelColor}
                onChange={(e) => setLabelColor(e.target.value)}
                className="h-10 w-12 cursor-pointer rounded-xl border border-border bg-surface p-1"
                aria-label={t('labelColor')}
              />
              <input
                type="text"
                required
                value={labelName}
                onChange={(e) => setLabelName(e.target.value)}
                placeholder={t('labelName')}
                className="flex-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <input
              type="text"
              value={labelDesc}
              onChange={(e) => setLabelDesc(e.target.value)}
              placeholder={t('labelDesc')}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1 rounded-xl bg-brand py-2.5 text-xs font-semibold text-brand-foreground"
            >
              <Plus className="w-4 h-4" />
              {t('addLabel')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
