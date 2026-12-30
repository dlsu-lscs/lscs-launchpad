'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { FiChevronRight, FiInbox, FiLock, FiSearch, FiX } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch, getSession } from '@/lib/api';
import { COPY } from '@/lib/copy';
import { formatShortTimestamp } from '@/lib/format';
import type { DeploymentIntent } from '@/lib/api';

type FilterKey = 'all' | 'pending_review' | 'attention' | 'verified';

const FILTER_LABELS: ReadonlyArray<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'pending_review', label: 'Pending review' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'verified', label: 'Verified' },
];

function matchesFilter(intent: DeploymentIntent, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'pending_review') return intent.status === 'pending_review';
  if (filter === 'attention') {
    return (
      intent.status === 'unknown_reconcile' ||
      intent.status === 'failed' ||
      intent.status === 'rejected'
    );
  }
  return intent.status === 'verified_ready';
}

function DeploymentsContent() {
  const searchParams = useSearchParams();
  const initialParam = searchParams.get('status');
  const initialFilter: FilterKey =
    initialParam === 'pending_review' || initialParam === 'attention' || initialParam === 'verified'
      ? initialParam
      : 'all';

  const [intents, setIntents] = useState<DeploymentIntent[]>([]);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>(initialFilter);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, sess] = await Promise.all([
        apiFetch<{ intents: DeploymentIntent[] }>('/api/v1/intents'),
        getSession().catch(() => null),
      ]);
      setIntents(data.intents);
      if (sess?.executorMode) setExecutorMode(sess.executorMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deployments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo<Record<FilterKey, number>>(
    () => ({
      all: intents.length,
      pending_review: intents.filter((i) => matchesFilter(i, 'pending_review')).length,
      attention: intents.filter((i) => matchesFilter(i, 'attention')).length,
      verified: intents.filter((i) => matchesFilter(i, 'verified')).length,
    }),
    [intents]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return intents
      .filter((item) => matchesFilter(item, filter))
      .filter((item) => {
        if (!q) return true;
        return `${item.summary} ${item.serviceId} ${item.commitSha} ${item.requestedByEmail} ${item.status}`
          .toLowerCase()
          .includes(q);
      });
  }, [intents, filter, query]);

  return (
    <AppShell title="Deployments">
      <div className="mb-7">
        <h1 className="text-[32px] font-semibold leading-[1.08] tracking-[-0.04em] text-[var(--ink)] sm:text-[38px]">
          {COPY.brand.deploymentsTitle}
        </h1>
        <p className="mt-2.5 max-w-xl text-[14.5px] leading-relaxed text-[var(--ink-2)]">
          {COPY.brand.deploymentsSubtitle}
        </p>
      </div>

      {/* Filter Tabs + Search */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter deployments by status"
          className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--well)] p-1"
        >
          {FILTER_LABELS.map(({ key, label }) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(key)}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--sheet)] text-[var(--ink)] shadow-sm'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span>{label}</span>
                {!loading && !error && (
                  <span className="mono text-[11px] text-[var(--ink-3)] tabular-nums">
                    {counts[key]}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-[270px]">
          <FiSearch
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]"
            aria-hidden="true"
          />
          <input
            id="deployment-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter service, SHA, or summary…"
            aria-label="Filter deployments"
            className="h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] pr-8 pl-9 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear filter"
              className="absolute top-1/2 right-1.5 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-[var(--ink-3)] hover:bg-[var(--hover)]"
            >
              <FiX className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {loading && (
        <div
          className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]"
          role="status"
          aria-live="polite"
        >
          <span className="sr-only">Loading deployments…</span>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4 last:border-b-0"
            >
              <div className="space-y-2">
                <div className="h-4 w-56 rounded bg-[var(--well)]" />
                <div className="h-3 w-40 rounded bg-[var(--well)]" />
              </div>
              <div className="h-6 w-24 rounded-full bg-[var(--well)]" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet rounded-xl p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">
            Could not load deployments
          </div>
          <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)]"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--sheet)] px-6 py-14 text-center">
          <FiInbox className="h-6 w-6 text-[var(--ink-3)]" aria-hidden="true" />
          <div className="text-[14.5px] font-semibold text-[var(--ink)]">
            {intents.length === 0 ? 'No deployment requests yet' : 'No matching deployments'}
          </div>
          <p className="max-w-sm text-[13px] text-[var(--ink-2)]">
            {intents.length === 0 ? (
              <>
                Open a service from{' '}
                <Link href="/services" className="underline hover:text-[var(--ink)]">
                  Services
                </Link>{' '}
                to submit a request.
              </>
            ) : (
              'Try switching the status filter or clearing your search query.'
            )}
          </p>
          {intents.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setQuery('');
              }}
              className="mt-2 inline-flex min-h-9 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px] font-semibold hover:bg-[var(--hover)]"
            >
              Reset filters
            </button>
          )}
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]">
          <div
            aria-hidden="true"
            className="hidden h-11 grid-cols-[minmax(0,2fr)_72px_minmax(0,1.15fr)_156px_102px_18px] items-center gap-3 border-b border-[var(--line)] bg-[var(--well)]/70 px-5 text-[12px] font-medium text-[var(--ink-2)] lg:grid"
          >
            <span>Request</span>
            <span>Revision</span>
            <span>Requester</span>
            <span>Status</span>
            <span>Created</span>
            <span />
          </div>
          <ul>
            {filtered.map((item) => (
              <li key={item.id} className="border-b border-[var(--line)] last:border-b-0">
                <Link
                  href={`/deployments/${item.id}`}
                  className="lp-table-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,2fr)_72px_minmax(0,1.15fr)_156px_102px_18px]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[14.5px] font-semibold text-[var(--ink)]">
                      {item.summary}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-[var(--ink-3)]">
                      <span className="mono">{item.serviceId}</span> ·{' '}
                      <span className="capitalize">{item.environment}</span>
                      <span className="md:hidden">
                        {' '}· <span className="mono">rev {item.commitSha.slice(0, 7)}</span>
                      </span>
                    </div>
                  </div>
                  <span className="mono hidden text-[12px] text-[var(--ink-2)] md:inline">
                    {item.commitSha.slice(0, 7)}
                  </span>
                  <span className="hidden truncate text-[12.5px] text-[var(--ink-2)] md:inline">
                    {item.requestedByEmail}
                  </span>
                  <div className="justify-self-end md:justify-self-start">
                    <StatusPill status={item.status} />
                  </div>
                  <span
                    className="hidden text-[12px] text-[var(--ink-3)] tabular-nums md:inline"
                    title={item.createdAt}
                  >
                    {formatShortTimestamp(item.createdAt)}
                  </span>
                  <FiChevronRight
                    className="hidden h-4 w-4 text-[var(--ink-3)] lg:block"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {executorMode === 'disabled' && (
        <p className="mt-4 flex items-center gap-2 text-[13px] text-[var(--ink-2)]">
          <FiLock className="h-4 w-4 shrink-0 text-[var(--attn-ink)]" aria-hidden="true" />
          <span>{COPY.hold.deploymentListNote}</span>
        </p>
      )}
    </AppShell>
  );
}

export default function DeploymentsPage() {
  return (
    <Suspense
      fallback={
        <AppShell title="Deployments">
          <div className="py-10 text-[13.5px] text-[var(--ink-2)]" role="status">
            Loading deployments…
          </div>
        </AppShell>
      }
    >
      <DeploymentsContent />
    </Suspense>
  );
}
