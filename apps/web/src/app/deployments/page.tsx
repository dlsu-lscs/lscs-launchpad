'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { FiChevronRight, FiInbox } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch } from '@/lib/api';
import type { DeploymentIntent } from '@/lib/api';

export default function DeploymentsPage() {
  const [intents, setIntents] = useState<DeploymentIntent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ intents: DeploymentIntent[] }>('/api/v1/intents');
      setIntents(data.intents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deployments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AppShell title="Deployments">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold tracking-tight text-[var(--ink)]">Deployments</h1>
          <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">
            Governed deployment intents, approvals, executions, and readiness evidence.
          </p>
        </div>
      </div>

      {loading && <div className="lp-sheet p-6 text-[13.5px] text-[var(--ink-2)]" role="status">Loading deployments…</div>}

      {!loading && error && (
        <div className="lp-sheet p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load deployments</div>
          <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)]"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && intents.length === 0 && (
        <div className="lp-sheet flex flex-col items-center gap-2 px-6 py-12 text-center">
          <FiInbox className="h-6 w-6 text-[var(--ink-3)]" aria-hidden="true" />
          <div className="text-[14px] font-semibold text-[var(--ink)]">No deployment intents yet</div>
          <p className="text-[13px] text-[var(--ink-2)]">
            Open a service from <Link href="/services" className="underline">Services</Link> to submit an intent.
          </p>
        </div>
      )}

      {!loading && !error && intents.length > 0 && (
        <div className="lp-sheet overflow-hidden">
          <ul>
            {intents.map((item) => (
              <li key={item.id} className="border-b border-[var(--line)] last:border-b-0">
                <Link
                  href={`/deployments/${item.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-[var(--hover)]"
                >
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-[var(--ink)]">{item.summary}</div>
                    <div className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">
                      {item.serviceId} · <span className="capitalize">{item.environment}</span> ·{' '}
                      <span className="mono">rev {item.commitSha.slice(0, 7)}</span> · {item.requestedByEmail}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusPill status={item.status} />
                    <FiChevronRight className="h-4 w-4 text-[var(--ink-3)]" aria-hidden="true" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AppShell>
  );
}
