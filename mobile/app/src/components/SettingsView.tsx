import React from 'react';
import { ArrowLeft, ChevronRight, Mail, Sliders, Sparkles, Tags } from 'lucide-react';
import { useSwipeBack } from '../lib/useSwipeBack';
import { useApp, type SettingsSection } from '../state/AppContext';
import { AccountsSettings } from './settings/AccountsSettings';
import { AISettings } from './settings/AISettings';
import { GeneralSettings } from './settings/GeneralSettings';
import { RulesViewsLabelsSettings } from './settings/RulesViewsLabelsSettings';

export const SettingsView: React.FC = () => {
  const { connection, settingsSection: section, setSettingsSection: setSection, t } = useApp();
  const swipe = useSwipeBack({
    onBack: () => setSection('root'),
    enabled: section !== 'root',
  });

  const sectionTitle =
    section === 'accounts'
      ? t('settingsAccounts')
      : section === 'ai'
        ? t('settingsAI')
        : section === 'rules'
          ? t('settingsRulesViewsLabels')
          : section === 'general'
            ? t('settingsGeneral')
            : t('settingsTitle');

  const rows: Array<{
    id: SettingsSection;
    title: string;
    desc: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      id: 'accounts',
      title: t('settingsAccounts'),
      desc: t('settingsAccountsDesc'),
      icon: <Mail className="w-5 h-5" />,
      accent: 'bg-blue-500/12 text-blue-600 dark:text-blue-400',
    },
    {
      id: 'ai',
      title: t('settingsAI'),
      desc: t('settingsAIDesc'),
      icon: <Sparkles className="w-5 h-5" />,
      accent: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    },
    {
      id: 'rules',
      title: t('settingsRulesViewsLabels'),
      desc: t('settingsRulesViewsLabelsDesc'),
      icon: <Tags className="w-5 h-5" />,
      accent: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    },
    {
      id: 'general',
      title: t('settingsGeneral'),
      desc: t('settingsGeneralDesc'),
      icon: <Sliders className="w-5 h-5" />,
      accent: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    },
  ];

  return (
    <div
      className="flex h-full flex-col bg-background"
      {...swipe.bind}
      style={
        swipe.offsetX > 0
          ? {
              transform: `translate3d(${swipe.offsetX}px, 0, 0)`,
              transition: swipe.dragging ? 'none' : 'transform 180ms ease-out',
            }
          : undefined
      }
    >
      <header className="glass-bar shrink-0 border-b border-border px-3 py-2.5 pt-safe">
        <div className="flex items-center gap-2">
          {section !== 'root' && (
            <button
              type="button"
              onClick={() => setSection('root')}
              className="rounded-xl p-2 hover:bg-muted"
              aria-label={t('back')}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <h1 className="text-lg font-semibold px-1">{sectionTitle}</h1>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        {section === 'root' && (
          <div className="p-4 space-y-3">
            {rows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => setSection(row.id)}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-border bg-card p-4 text-left shadow-xs hover:bg-muted/50 active:scale-[0.99] transition"
              >
                <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${row.accent}`}>
                  {row.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{row.title}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{row.desc}</div>
                </div>
                <ChevronRight className="w-5 h-5 shrink-0 text-muted-foreground" />
              </button>
            ))}

            {connection && (
              <div className="mt-6 rounded-2xl border border-border bg-surface px-4 py-3 text-xs text-muted-foreground space-y-1">
                <div className="font-semibold text-foreground">Godwit Mobile Engine</div>
                <div>
                  Version: {connection.version} · Mode: {connection.mode} · Platform: {connection.platform}
                </div>
                {connection.port > 0 && <div>Loopback: http://127.0.0.1:{connection.port}</div>}
              </div>
            )}
          </div>
        )}

        {section === 'accounts' && <AccountsSettings />}
        {section === 'ai' && <AISettings />}
        {section === 'rules' && <RulesViewsLabelsSettings />}
        {section === 'general' && <GeneralSettings />}
      </div>
    </div>
  );
};
