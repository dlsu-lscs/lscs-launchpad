'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiArrowRight,
  FiChevronRight,
  FiCode,
  FiCpu,
  FiHelpCircle,
  FiInbox,
  FiLayout,
  FiSearch,
  FiX,
} from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch } from '@/lib/api';
import type { DeploymentIntent, ServiceItem } from '@/lib/api';
import { COPY } from '@/lib/copy';

function serviceIcon(type: ServiceItem['type']) {
  if (type === 'website') return FiLayout;
  if (type === 'worker') return FiCpu;
  return FiCode;
}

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
    <AppShell title="Services">
      {/* Level 2 Arrival Card — static source-backed React Bits Dither texture */}
      <section className="relative isolate mb-8 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)] px-6 py-7 sm:px-9 sm:py-8">
        <div aria-hidden="true" className="catalog-texture">
          <img
            className="lp-mark-light"
            src="/brand/catalog-dither-light.png"
            alt=""
            width={600}
            height={220}
          />
          <img
            className="lp-mark-dark"
            src="/brand/catalog-dither-dark.png"
            alt=""
            width={600}
            height={220}
          />
        </div>
        <div className="relative z-10 max-w-[76%] sm:max-w-[66%]">
          <h1 className="text-[32px] font-semibold leading-[1.08] tracking-[-0.04em] text-[var(--ink)] sm:text-[38px]">
            {COPY.brand.servicesTitle}
          </h1>
          <p className="mt-2.5 max-w-md text-[14.5px] leading-relaxed text-[var(--ink-2)]">
            {COPY.brand.servicesSubtitle}
          </p>
          <div className="mt-3 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-[var(--ink-2)]">
            {!loading && !error && (pendingReviewCount > 0 || attentionCount > 0) ? (
              <>
                {pendingReviewCount > 0 && (
                  <Link
                    href="/deployments?status=pending_review"
                    className="inline-flex items-center gap-1 font-semibold text-[var(--hist-ink)] hover:underline"
                  >
                    <span className="tabular-nums">{pendingReviewCount}</span> awaiting independent review
                    <FiArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
                {attentionCount > 0 && (
                  <Link
                    href="/deployments?status=attention"
                    className="inline-flex items-center gap-1 font-semibold text-[var(--attn-ink)] hover:underline"
                  >
                    <span className="tabular-nums">{attentionCount}</span> needing reconciliation
                    <FiArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
              </>
            ) : null}
          </div>
        </div>
      </section>

      {/* Catalog Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Registered services
          </h2>
          <span
            className="text-[13px] tabular-nums text-[var(--ink-3)]"
            aria-live="polite"
          >
            {loading
              ? 'Loading…'
              : `${filtered.length} ${filtered.length === 1 ? 'service' : 'services'}`}
          </span>
        </div>

        <div className="relative w-full sm:w-[290px]">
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
            placeholder="Search services…"
            aria-label="Search services"
            className="h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] pr-9 pl-9 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] transition-colors focus:border-[var(--ink)] sm:pr-11"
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
      </div>

      {/* Loading state */}
      {loading && (
        <div
          className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]"
          role="status"
          aria-live="polite"
        >
          <span className="sr-only">Loading services…</span>
          {[0, 1].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between border-b border-[var(--line)] px-5 py-5 last:border-b-0"
            >
              <div className="flex items-center gap-3.5">
                <div className="h-10 w-10 rounded-lg bg-[var(--well)]" />
                <div className="space-y-2">
                  <div className="h-4 w-32 rounded bg-[var(--well)]" />
                  <div className="h-3 w-44 rounded bg-[var(--well)]" />
                </div>
              </div>
              <div className="h-6 w-24 rounded-full bg-[var(--well)]" />
            </div>
          ))}
        </div>
      )}

      {/* Error state */}
      {!loading && error && (
        <div className="lp-sheet rounded-xl p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">
            Could not load services
          </div>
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

      {/* Empty / No-match state */}
      {!loading && !error && filtered.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--sheet)] px-6 py-14 text-center">
          <FiInbox className="h-6 w-6 text-[var(--ink-3)]" aria-hidden="true" />
          <div className="text-[14.5px] font-semibold text-[var(--ink)]">
            {services.length === 0 ? 'No services registered yet' : 'No matching services'}
          </div>
          <p className="max-w-sm text-[13px] text-[var(--ink-2)]">
            {services.length === 0
              ? 'Registered services will appear here once catalog onboarding is complete.'
              : `No service matches “${query.trim()}”. Try another name, repository, or owner team.`}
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

      {/* Responsive Catalog Card — full columns on lg+, stacked zero-scroll rows on mobile/tablet */}
      {!loading && !error && filtered.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]">
          <div
            aria-hidden="true"
            className="hidden h-11 grid-cols-[minmax(0,2.2fr)_minmax(0,1.1fr)_minmax(96px,0.85fr)_156px_18px] items-center gap-3 border-b border-[var(--line)] bg-[var(--well)]/70 px-5 text-[12px] font-medium text-[var(--ink-2)] lg:grid"
          >
            <span>Service</span>
            <span>Owner team</span>
            <span>Environment</span>
            <span>Readiness</span>
            <span />
          </div>
          <ul>
            {filtered.map((s) => {
              const latest = latestIntentByService.get(s.id);
              const Icon = serviceIcon(s.type);
              return (
                <li key={s.id} className="border-b border-[var(--line)] last:border-b-0">
                  <Link
                    href={`/services/${s.id}`}
                    className="lp-table-row flex flex-col gap-3 px-4 py-4 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-x-3 sm:gap-y-2 sm:px-5 sm:py-5 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.1fr)_minmax(96px,0.85fr)_156px_18px]"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        aria-hidden="true"
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-[var(--line)] bg-[var(--well)] text-[var(--ink-2)]"
                      >
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                          {s.name}
                        </div>
                        <div className="mono mt-0.5 truncate text-[12px] text-[var(--ink-3)]">
                          {s.repo}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--ink-2)] lg:hidden">
                          <span>{s.ownerTeam}</span>
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">{s.environment}</span>
                        </div>
                      </div>
                    </div>
                    <span className="hidden truncate text-[13.5px] text-[var(--ink-2)] lg:inline">
                      {s.ownerTeam}
                    </span>
                    <span className="hidden text-[13.5px] capitalize text-[var(--ink-2)] lg:inline">
                      {s.environment}
                    </span>
                    <div className="pl-[54px] sm:pl-0 sm:justify-self-end lg:justify-self-start">
                      <StatusPill status={latest ? latest.status : 'unverified'} />
                    </div>
                    <FiChevronRight
                      className="hidden h-4 w-4 text-[var(--ink-3)] lg:block"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Calm Readiness Footnote */}
      <p className="mt-3.5 flex items-start gap-2 text-[12.5px] text-[var(--ink-3)]">
        <FiHelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{COPY.brand.servicesReadinessNote}</span>
      </p>
    </AppShell>
  );
}
