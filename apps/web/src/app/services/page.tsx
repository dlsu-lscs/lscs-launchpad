'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiArrowRight, FiChevronRight, FiInbox, FiSearch, FiX } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { SignalHorizonAccent } from '@/components/SignalHorizonAccent';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch } from '@/lib/api';
import type { DeploymentIntent, ServiceItem } from '@/lib/api';

export default function ServicesPage() {
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [intents, setIntents] = useState<DeploymentIntent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [svcRes, intRes] = await Promise.all([
        apiFetch<{ services: ServiceItem[] }>('/api/v1/services'),
        apiFetch<{ intents: DeploymentIntent[] }>('/api/v1/intents').catch(() => ({ intents: [] })),
      ]);
      setServices(svcRes.services);
      setIntents(intRes.intents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const latestIntentByService = useMemo(() => {
    const map = new Map<string, DeploymentIntent>();
    const sorted = [...intents].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    for (const item of sorted) {
      if (!map.has(item.serviceId)) map.set(item.serviceId, item);
    }
    return map;
  }, [intents]);

  const pendingReviewCount = useMemo(
    () => intents.filter((i) => i.status === 'pending_review').length,
    [intents]
  );

  const attentionCount = useMemo(
    () => intents.filter((i) => i.status === 'unknown_reconcile').length,
    [intents]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return services;
    return services.filter((s) =>
      `${s.name} ${s.id} ${s.ownerTeam} ${s.environment} ${s.repo} ${s.system}`
        .toLowerCase()
        .includes(q)
    );
  }, [services, query]);

  return (
    <AppShell title="Services" breadcrumbs={[{ label: 'Services' }]} fullBleed>
      {/* Level 2 Arrival Header — restrained static Signal Horizon motif (0 rAF) */}
      <section className="relative overflow-hidden border-b border-[var(--line)] bg-[var(--sheet)]">
        <SignalHorizonAccent />
        <div className="relative z-10 mx-auto max-w-[1120px] px-4 py-6 md:px-6 md:py-7">
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.025em] text-[var(--ink)]">
            Services
          </h1>
          <p className="mt-1.5 max-w-xl text-[13.5px] text-[var(--ink-2)]">
            Discover registered services and initiate governed nonproduction deployments.
          </p>

          <div className="mt-3.5 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-[var(--ink-2)]">
            {!loading && !error ? (
              <>
                <span>
                  <strong className="font-semibold text-[var(--ink)] tabular-nums">{services.length}</strong>{' '}
                  registered service{services.length === 1 ? '' : 's'}
                </span>
                {pendingReviewCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-[var(--line-strong)]">·</span>
                    <Link
                      href="/deployments?status=pending_review"
                      className="inline-flex items-center gap-1 font-semibold text-[var(--hist-ink)] hover:underline"
                    >
                      <span className="tabular-nums">{pendingReviewCount}</span> awaiting independent review
                      <FiArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </>
                )}
                {attentionCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-[var(--line-strong)]">·</span>
                    <Link
                      href="/deployments?status=attention"
                      className="inline-flex items-center gap-1 font-semibold text-[var(--attn-ink)] hover:underline"
                    >
                      <span className="tabular-nums">{attentionCount}</span> needing reconciliation
                      <FiArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </>
                )}
              </>
            ) : (
              <span className="text-[var(--ink-3)]">{loading ? 'Loading catalog…' : ''}</span>
            )}
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1120px] px-4 pt-6 md:px-6">
        {/* Search & Count Toolbar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-[360px]">
            <FiSearch
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              id="service-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, owner, or repo…"
              aria-label="Search services"
              className="h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] pr-9 pl-9 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] transition-colors focus:border-[var(--ink)] sm:pr-12"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-[var(--ink-3)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              >
                <FiX className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="mono pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-[var(--line)] bg-[var(--well)] px-1.5 py-0.5 text-[11px] text-[var(--ink-3)] sm:inline"
              >
                /
              </kbd>
            )}
          </div>
          {!loading && !error && (
            <div className="text-[12.5px] text-[var(--ink-3)] tabular-nums">
              Showing {filtered.length} of {services.length}
            </div>
          )}
        </div>

        {/* Loading state (zero-CLS structural rows) */}
        {loading && (
          <div className="border-t border-[var(--ink)]/20" role="status" aria-live="polite">
            <span className="sr-only">Loading services…</span>
            {[0, 1].map((row) => (
              <div
                key={row}
                className="flex items-center justify-between border-b border-[var(--line)] px-3 py-4"
              >
                <div className="space-y-2">
                  <div className="h-4 w-36 rounded bg-[var(--well)]" />
                  <div className="h-3 w-48 rounded bg-[var(--well)]" />
                </div>
                <div className="h-6 w-24 rounded-full bg-[var(--well)]" />
              </div>
            ))}
          </div>
        )}

        {/* Error state */}
        {!loading && error && (
          <div className="lp-sheet p-6" role="alert">
            <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load services</div>
            <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-4 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold transition-colors hover:bg-[var(--hover)]"
            >
              Try again
            </button>
          </div>
        )}

        {/* Empty state */}
        {!loading && !error && filtered.length === 0 && (
          <div className="flex flex-col items-center gap-2 border-y border-[var(--line)] px-6 py-14 text-center">
            <FiInbox className="h-6 w-6 text-[var(--ink-3)]" aria-hidden="true" />
            <div className="text-[14px] font-semibold text-[var(--ink)]">
              {services.length === 0 ? 'No services registered yet' : `No services match “${query.trim()}”`}
            </div>
            <p className="max-w-sm text-[13px] text-[var(--ink-2)]">
              {services.length === 0
                ? 'Registered services will appear here once catalog onboarding is complete.'
                : 'Try searching by service name, repository, owner team, or environment.'}
            </p>
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                className="mt-2 inline-flex min-h-9 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px] font-semibold hover:bg-[var(--hover)]"
              >
                Clear search
              </button>
            )}
          </div>
        )}

        {/* Hairline Architectural Table */}
        {!loading && !error && filtered.length > 0 && (
          <div className="border-t border-[var(--ink)]">
            <div
              aria-hidden="true"
              className="hidden h-10 grid-cols-[minmax(0,2fr)_minmax(0,1.1fr)_minmax(88px,0.8fr)_148px_72px_16px] items-center gap-3 border-b border-[var(--line)] px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)] lg:grid"
            >
              <span>Service</span>
              <span>Owner team</span>
              <span>Environment</span>
              <span>Latest status</span>
              <span>Revision</span>
              <span />
            </div>
            <ul>
              {filtered.map((s) => {
                const latest = latestIntentByService.get(s.id);
                return (
                  <li key={s.id} className="border-b border-[var(--line)]">
                    <Link
                      href={`/services/${s.id}`}
                      className="lp-table-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.1fr)_minmax(88px,0.8fr)_148px_72px_16px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold text-[var(--ink)]">{s.name}</div>
                        <div className="mono mt-0.5 truncate text-[12px] text-[var(--ink-3)]">
                          {s.repo}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--ink-2)] lg:hidden">
                          {s.ownerTeam} · <span className="capitalize">{s.environment}</span>
                          {latest ? (
                            <>
                              {' '}· <span className="mono">rev {latest.commitSha.slice(0, 7)}</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                      <span className="hidden truncate text-[13px] text-[var(--ink-2)] lg:inline">
                        {s.ownerTeam}
                      </span>
                      <span className="hidden text-[13px] capitalize text-[var(--ink-2)] lg:inline">
                        {s.environment}
                      </span>
                      <div className="justify-self-end lg:justify-self-start">
                        <StatusPill status={latest ? latest.status : 'unverified'} />
                      </div>
                      <span className="mono hidden text-[12px] text-[var(--ink-2)] lg:inline">
                        {latest ? latest.commitSha.slice(0, 7) : '—'}
                      </span>
                      <FiChevronRight className="hidden h-4 w-4 text-[var(--ink-3)] lg:block" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </AppShell>
  );
}
