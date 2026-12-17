import React, { useEffect, useState } from 'react';
import { Loader2, Paperclip, Search, Star, X } from 'lucide-react';
import { formatRelativeDate, parseSenderName } from '../lib/format';
import { rpc } from '../lib/rpc';
import { useApp } from '../state/AppContext';
import type { MessageSummary, SearchQuery } from '../types/godwit';

export const SearchView: React.FC = () => {
  const { accounts, labels, openThread, setActiveTab, locale, t } = useApp();

  const [queryText, setQueryText] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [starredOnly, setStarredOnly] = useState(false);
  const [hasAttachments, setHasAttachments] = useState(false);
  const [accountId, setAccountId] = useState<number>(0);
  const [labelId, setLabelId] = useState<number>(0);

  const [results, setResults] = useState<MessageSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const hasFilters = Boolean(
    queryText.trim() || unreadOnly || starredOnly || hasAttachments || accountId || labelId,
  );

  useEffect(() => {
    if (!hasFilters) {
      setResults([]);
      setHasSearched(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      setLoading(true);
      setHasSearched(true);
      try {
        const q: SearchQuery = {
          Text: queryText.trim() || undefined,
          AccountID: accountId || undefined,
          LabelID: labelId || undefined,
          Unread: unreadOnly ? true : undefined,
          Starred: starredOnly ? true : undefined,
          HasAttachments: hasAttachments || undefined,
        };
        const res = await rpc.searchWith(q, 50);
        if (!cancelled) {
          setResults(res ?? []);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryText, unreadOnly, starredOnly, hasAttachments, accountId, labelId, hasFilters]);

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Search Header */}
      <header className="glass-bar shrink-0 border-b border-border px-4 pb-3 pt-safe">
        <div className="mt-2.5 flex items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2.5 shadow-xs">
          <Search className="w-4 h-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            aria-label={t('tabSearch')}
          />
          {queryText && (
            <button type="button" onClick={() => setQueryText('')} className="text-muted-foreground">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Filter Chips */}
        <div className="no-scrollbar mt-2.5 flex items-center gap-2 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${
              unreadOnly ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground'
            }`}
          >
            {t('filterUnread')}
          </button>
          <button
            type="button"
            onClick={() => setStarredOnly((v) => !v)}
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${
              starredOnly ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground'
            }`}
          >
            {t('filterStarred')}
          </button>
          <button
            type="button"
            onClick={() => setHasAttachments((v) => !v)}
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${
              hasAttachments ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground'
            }`}
          >
            {t('filterAttachments')}
          </button>

          <select
            value={accountId}
            onChange={(e) => setAccountId(Number(e.target.value))}
            className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground outline-none"
            aria-label={t('filterAccount')}
          >
            <option value={0}>{t('allAccounts')}</option>
            {accounts.map((a) => (
              <option key={a.ID} value={a.ID}>
                {a.Alias || a.Email}
              </option>
            ))}
          </select>

          {labels.length > 0 && (
            <select
              value={labelId}
              onChange={(e) => setLabelId(Number(e.target.value))}
              className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground outline-none"
              aria-label={t('filterLabel')}
            >
              <option value={0}>{t('filterLabel')}</option>
              {labels.map((l) => (
                <option key={l.ID} value={l.ID}>
                  {l.Name}
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      {/* Results */}
      <div className="flex-1 overflow-y-auto divide-y divide-border">
        {loading && (
          <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            {t('loading')}
          </div>
        )}

        {!loading && !hasSearched && (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center text-muted-foreground">
            <Search className="w-10 h-10 mb-3 opacity-30" />
            <p className="text-sm">{t('searchEmptyPrompt')}</p>
          </div>
        )}

        {!loading && hasSearched && results.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center text-muted-foreground">
            <p className="text-sm">{t('searchNoResults')}</p>
          </div>
        )}

        {!loading && results.length > 0 && (
          <>
            <div className="px-4 py-2 text-xs text-muted-foreground bg-surface">
              {t('searchResultsCount', { n: results.length })}
            </div>
            {results.map((m) => {
              const sender = parseSenderName(m.From);
              const unread = !(m.Flags ?? []).includes('\\Seen');
              const starred = (m.Flags ?? []).includes('\\Flagged');
              return (
                <button
                  key={m.ID}
                  type="button"
                  onClick={() => {
                    openThread(m.ThreadID);
                    setActiveTab('mail');
                  }}
                  className="flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-muted/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`truncate text-sm ${unread ? 'font-bold' : 'font-medium'}`}>
                      {sender.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {formatRelativeDate(m.Date, locale)}
                    </span>
                  </div>
                  <div className={`truncate text-sm ${unread ? 'font-semibold' : ''}`}>{m.Subject}</div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="line-clamp-1 text-xs text-muted-foreground">{m.Snippet}</p>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {m.HasAttachments && <Paperclip className="w-3.5 h-3.5 text-muted-foreground" />}
                      {starred && <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />}
                    </div>
                  </div>
                </button>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
};
