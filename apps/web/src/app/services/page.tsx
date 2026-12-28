'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiChevronRight, FiInbox, FiSearch } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch } from '@/lib/api';
import type { ServiceItem } from '@/lib/api';

export default function ServicesPage() {
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ services: ServiceItem[] }>('/api/v1/services');
      setServices(data.services);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return services;
    return services.filter((s) =>
      `${s.name} ${s.ownerTeam} ${s.environment} ${s.repo}`.toLowerCase().includes(q)
    );
  }, [services, query]);

  return (
    <AppShell title="Services">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold tracking-tight text-[var(--ink)]">Services</h1>
          <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">
            {loading ? 'Loading catalog…' : `${filtered.length} service${filtered.length === 1 ? '' : 's'} · PostgreSQL-backed catalog`}
          </p>
        </div>
        <div className="relative w-full sm:w-[280px]">
          <FiSearch
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]"
            aria-hidden="true"
          />
          <input
            id="service-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search services…"
            aria-label="Search services"
            className="h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] pr-3 pl-9 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
          />
        </div>
      </div>

      {loading && (
        <div className="lp-sheet p-6 text-[13.5px] text-[var(--ink-2)]" role="status">
          Loading services from Launchpad API…
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load services</div>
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
        <div className="lp-sheet flex flex-col items-center gap-2 px-6 py-12 text-center">
          <FiInbox className="h-6 w-6 text-[var(--ink-3)]" aria-hidden="true" />
          <div className="text-[14px] font-semibold text-[var(--ink)]">
            {services.length === 0 ? 'No services registered' : 'No matching services'}
          </div>
          <p className="text-[13px] text-[var(--ink-2)]">
            {services.length === 0
              ? 'Seed the local database with synthetic fixtures to test the workflow.'
              : 'Try a different name, team, or environment term.'}
          </p>
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="lp-sheet overflow-hidden">
          <div
            aria-hidden="true"
            className="hidden h-9 grid-cols-[minmax(180px,1.8fr)_minmax(110px,1fr)_minmax(100px,0.9fr)_minmax(120px,1fr)_24px] items-center gap-3 border-b border-[var(--line)] px-4 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)] md:grid"
          >
            <span>Service</span>
            <span>Owner team</span>
            <span>Environment</span>
            <span>Status</span>
            <span />
          </div>
          <ul>
            {filtered.map((s) => (
              <li key={s.id} className="border-b border-[var(--line)] last:border-b-0">
                <Link
                  href={`/services/${s.id}`}
                  className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 hover:bg-[var(--hover)] md:grid-cols-[minmax(180px,1.8fr)_minmax(110px,1fr)_minmax(100px,0.9fr)_minmax(120px,1fr)_24px]"
                >
                  <div>
                    <div className="text-[14px] font-semibold text-[var(--ink)]">{s.name}</div>
                    <div className="mono text-[12px] text-[var(--ink-3)] md:hidden">
                      {s.ownerTeam} · {s.environment}
                    </div>
                  </div>
                  <span className="hidden text-[13px] text-[var(--ink-2)] md:inline">{s.ownerTeam}</span>
                  <span className="hidden text-[13px] capitalize text-[var(--ink-2)] md:inline">{s.environment}</span>
                  <StatusPill status="unverified" />
                  <FiChevronRight className="hidden h-4 w-4 text-[var(--ink-3)] md:block" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AppShell>
  );
}
