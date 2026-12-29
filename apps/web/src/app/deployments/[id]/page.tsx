'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { FiChevronLeft } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch, ApiError, getSession } from '@/lib/api';
import type { IntentDetail, ReconcileLookupResult } from '@/lib/api';

export default function DeploymentDetailPage() {
  const params = useParams<{ id: string }>();
  const [bundle, setBundle] = useState<IntentDetail | null>(null);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled'>('fixture');
  const [readinessOverrideAllowed, setReadinessOverrideAllowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [presentKeys, setPresentKeys] = useState<Record<string, boolean>>({});
  const [reconcileNote, setReconcileNote] = useState('Confirmed state via operator inspection.');
  const [reconcileExternalId, setReconcileExternalId] = useState('');
  const [lookupResult, setLookupResult] = useState<ReconcileLookupResult | null>(null);
  const [targetUrl, setTargetUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, sess] = await Promise.all([
        apiFetch<IntentDetail>(`/api/v1/intents/${encodeURIComponent(params.id)}`),
        getSession().catch(() => null),
      ]);
      setBundle(data);
      const resolvedMode = sess?.executorMode ?? 'fixture';
      setExecutorMode(resolvedMode);
      setReadinessOverrideAllowed(Boolean(sess?.readinessOverrideAllowed));
      if (data.service) {
        setPresentKeys((prev) => {
          const next = { ...prev };
          for (const key of data.service!.requiredConfigKeys) {
            if (!(key in next)) next[key] = resolvedMode === 'fixture';
          }
          return next;
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deployment detail.');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (label: string, path: string, body: unknown) => {
    setBusy(true);
    setActionMsg(null);
    try {
      await apiFetch(path, { method: 'POST', body });
      setActionMsg({ tone: 'ok', text: `${label} succeeded.` });
      await load();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Action failed.';
      setActionMsg({ tone: 'err', text: msg });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleReconcileLookup = async () => {
    if (!bundle) return;
    setBusy(true);
    setActionMsg(null);
    try {
      const res = await apiFetch<ReconcileLookupResult>(
        `/api/v1/intents/${bundle.intent.id}/reconcile/lookup`,
        { method: 'POST', body: {} }
      );
      setLookupResult(res);
      if (res.externalDeploymentId) setReconcileExternalId(res.externalDeploymentId);
      setActionMsg({
        tone: 'ok',
        text: res.found
          ? `Found matching ${res.executorMode} execution (${res.externalDeploymentId ?? 'no ID'}, status: ${res.status ?? 'unknown'}).`
          : `No matching ${res.executorMode} execution found for correlation ${res.correlationId.slice(0, 8)}.`,
      });
      await load();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Lookup failed.';
      setActionMsg({ tone: 'err', text: msg });
    } finally {
      setBusy(false);
    }
  };

  const isDokploy = executorMode === 'dokploy';
  const isDisabled = executorMode === 'disabled';
  const unmappedTarget = isDokploy && bundle?.targetMapped === false;
  const requiredKeys = bundle?.service?.requiredConfigKeys ?? [];
  const selectedConfigKeys = requiredKeys.filter((k) => presentKeys[k]);

  return (
    <AppShell title={bundle ? `Intent ${bundle.intent.commitSha.slice(0, 7)}` : 'Deployment'}>
      <Link
        href="/deployments"
        className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
      >
        <FiChevronLeft className="h-4 w-4" aria-hidden="true" />
        Deployments
      </Link>

      {loading && (
        <div className="lp-sheet p-6 text-[13.5px] text-[var(--ink-2)]" role="status">
          Loading intent…
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load deployment</div>
          <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
        </div>
      )}

      {!loading && bundle && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-bold tracking-tight text-[var(--ink)]">{bundle.intent.summary}</h1>
              <p className="mt-1 text-[13px] text-[var(--ink-2)]">
                {bundle.intent.serviceId} · <span className="capitalize">{bundle.intent.environment}</span> ·{' '}
                <span className="mono">rev {bundle.intent.commitSha.slice(0, 7)}</span>
              </p>
            </div>
            <StatusPill status={bundle.intent.status} />
          </div>

          <div className="lp-sheet grid grid-cols-1 divide-y divide-[var(--line)] md:grid-cols-4 md:divide-x md:divide-y-0">
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Intent SHA-256
              </div>
              <div className="mono mt-1 break-all text-[12px] text-[var(--ink)]">
                {bundle.intent.intentSha256.slice(0, 24)}…
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Artifact digest
              </div>
              <div className="mono mt-1 break-all text-[12px] text-[var(--ink)]">
                {bundle.intent.artifactDigest
                  ? `${bundle.intent.artifactDigest.slice(0, 23)}…`
                  : 'None'}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Requester
              </div>
              <div className="mt-1 text-[13px] text-[var(--ink)]">{bundle.intent.requestedByEmail}</div>
            </div>
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Approved by
              </div>
              <div className="mt-1 text-[13px] text-[var(--ink)]">
                {bundle.intent.approvedByEmail ?? 'Pending review'}
              </div>
            </div>
          </div>

          <div className="lp-sheet p-4">
            <div className="mb-3 text-[13px] font-semibold text-[var(--ink)]">
              Workflow actions{' '}
              <span className="font-normal text-[var(--ink-3)]">
                {isDokploy
                  ? '(Dokploy REST executor — immutable digest & HTTPS readiness enforced)'
                  : '(fixture executor only — zero live Dokploy calls)'}
              </span>
            </div>

            {isDisabled && (
              <div
                role="alert"
                className="mb-3 rounded-md border border-[var(--attn-ink)]/40 bg-[var(--attn-bg)] px-3 py-2 text-[12.5px] text-[var(--attn-ink)]"
              >
                Automated deployment dispatch and reconciliation are disabled under the active Dokploy security hold. Preflight, approval, and audit records remain available; dispatch-dependent readiness transitions remain held.
              </div>
            )}

            {unmappedTarget && (
              <div
                role="alert"
                className="mb-3 rounded-md border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] px-3 py-2 text-[12.5px] text-[var(--danger-ink)]"
              >
                Dispatch blocked: service <span className="mono">{bundle.intent.serviceId}</span> has no trusted Dokploy applicationId mapping.
              </div>
            )}

            {requiredKeys.length > 0 && (
              <div
                role="group"
                aria-labelledby="preflight-keys-label"
                className="mb-3 rounded-md border border-[var(--line)] bg-[var(--well)] p-3"
              >
                <div
                  id="preflight-keys-label"
                  className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]"
                >
                  Preflight config key names present (values never read)
                </div>
                <div className="mt-2 flex flex-wrap gap-4">
                  {requiredKeys.map((key) => (
                    <label key={key} className="inline-flex items-center gap-2 text-[12.5px] text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={Boolean(presentKeys[key])}
                        onChange={(e) =>
                          setPresentKeys((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-[var(--line-strong)]"
                      />
                      <span className="mono">{key}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction('Preflight', `/api/v1/intents/${bundle.intent.id}/preflight`, {
                    presentConfigKeys: selectedConfigKeys,
                  })
                }
                className="inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)] disabled:opacity-50"
              >
                Run preflight
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction('Approve', `/api/v1/intents/${bundle.intent.id}/approve`, {
                    expectedIntentSha256: bundle.intent.intentSha256,
                    rationale: isDokploy || isDisabled
                      ? 'Reviewed exact commit SHA and artifact digest.'
                      : 'Reviewed exact commit SHA in nonprod portal.',
                  })
                }
                className="inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)] disabled:opacity-50"
              >
                Approve exact intent
              </button>
              <button
                type="button"
                disabled={busy || unmappedTarget || isDisabled}
                onClick={() =>
                  void runAction(
                    isDokploy ? 'Dispatch to Dokploy' : 'Dispatch (fixture)',
                    `/api/v1/intents/${bundle.intent.id}/dispatch`,
                    isDokploy ? {} : { simulateOutcome: 'ok' }
                  )
                }
                className="lp-btn-primary inline-flex min-h-10 items-center rounded-md px-3.5 text-[13px] font-semibold disabled:opacity-50"
              >
                {isDokploy ? 'Dispatch to Dokploy' : isDisabled ? 'Dispatch held (security hold)' : 'Dispatch (fixture)'}
              </button>
              {!isDokploy && !isDisabled && process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      'Simulate timeout (fixture)',
                      `/api/v1/intents/${bundle.intent.id}/dispatch`,
                      { simulateOutcome: 'timeout' }
                    )
                  }
                  className="inline-flex min-h-10 items-center rounded-md border border-[var(--attn-ink)]/40 bg-[var(--attn-bg)] px-3.5 text-[13px] font-semibold text-[var(--attn-ink)] hover:brightness-95 disabled:opacity-50"
                >
                  Simulate timeout (fixture)
                </button>
              )}
            </div>

            {bundle.intent.status === 'unknown_reconcile' && (
              <div className="mt-4 rounded-md border border-[var(--attn-ink)]/30 bg-[var(--attn-bg)] p-3.5">
                <div className="text-[13px] font-semibold text-[var(--attn-ink)]">
                  Reconciliation required — blind retry blocked
                </div>
                <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                  Previous dispatch timed out or returned an ambiguous status. Query executor history before reconciling the single-writer slot.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || unmappedTarget || isDisabled}
                    onClick={() => void handleReconcileLookup()}
                    className="inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)] disabled:opacity-50"
                  >
                    {isDokploy ? 'Query Dokploy history' : isDisabled ? 'History lookup held' : 'Query fixture history'}
                  </button>
                  {lookupResult && (
                    <span className="mono text-[12px] text-[var(--ink-2)]">
                      {lookupResult.found
                        ? `Matched ${lookupResult.externalDeploymentId ?? 'execution'} (${lookupResult.status ?? 'unknown'})`
                        : `No match for corr ${lookupResult.correlationId.slice(0, 8)}`}
                    </span>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="reconcileExternalId" className="block text-[12px] font-semibold text-[var(--ink)]">
                      External deployment ID{isDokploy ? ' (required to confirm running)' : ''}
                    </label>
                    <input
                      id="reconcileExternalId"
                      value={reconcileExternalId}
                      onChange={(e) => setReconcileExternalId(e.target.value)}
                      placeholder="Populated by executor history lookup"
                      className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px]"
                    />
                  </div>
                  <div>
                    <label htmlFor="reconcileNote" className="block text-[12px] font-semibold text-[var(--ink)]">
                      Reconciliation note
                    </label>
                    <input
                      id="reconcileNote"
                      value={reconcileNote}
                      onChange={(e) => setReconcileNote(e.target.value)}
                      className="mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[13px]"
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || isDisabled || (isDokploy && !reconcileExternalId.trim())}
                    onClick={() =>
                      void runAction('Reconcile (confirmed running)', `/api/v1/intents/${bundle.intent.id}/reconcile`, {
                        resolution: 'confirmed_running',
                        ...(reconcileExternalId.trim() ? { externalDeploymentId: reconcileExternalId.trim() } : {}),
                        note: reconcileNote.trim(),
                      })
                    }
                    className="lp-btn-primary inline-flex min-h-10 items-center rounded-md px-3.5 text-[13px] font-semibold disabled:opacity-50"
                  >
                    Confirm running
                  </button>
                  <button
                    type="button"
                    disabled={busy || isDisabled}
                    onClick={() =>
                      void runAction('Reconcile (confirmed failed)', `/api/v1/intents/${bundle.intent.id}/reconcile`, {
                        resolution: 'confirmed_failed',
                        note: reconcileNote.trim(),
                      })
                    }
                    className="inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)] disabled:opacity-50"
                  >
                    Confirm failed
                  </button>
                </div>
              </div>
            )}

            {bundle.intent.status === 'dispatching' && (
              <div className="mt-4 rounded-md border border-[var(--line)] bg-[var(--well)] p-3.5">
                <div className="text-[13px] font-semibold text-[var(--ink)]">Independent readiness verification</div>
                <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                  Checks TLS, JSON readiness payload, service identity, expected commit revision{bundle.intent.artifactDigest ? ', and artifact digest' : ''} before releasing the single-writer slot.
                </p>
                <div className="mt-2.5 flex flex-wrap items-end gap-2">
                  {readinessOverrideAllowed ? (
                    <div className="min-w-[240px] flex-1">
                      <label htmlFor="targetUrl" className="block text-[12px] font-semibold text-[var(--ink)]">
                        Target URL (optional loopback test override)
                      </label>
                      <input
                        id="targetUrl"
                        value={targetUrl}
                        onChange={(e) => setTargetUrl(e.target.value)}
                        placeholder="Default: service FQDN policy"
                        className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px]"
                      />
                    </div>
                  ) : (
                    bundle.service && (
                      <div className="mono min-w-[240px] flex-1 rounded-md border border-[var(--line)] bg-[var(--sheet)] px-3 py-2 text-[12.5px] text-[var(--ink-2)]">
                        https://{bundle.service.fqdnPolicy}{bundle.service.readinessPath}
                      </div>
                    )
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        'Verify readiness',
                        `/api/v1/intents/${bundle.intent.id}/verify-readiness`,
                        readinessOverrideAllowed && targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}
                      )
                    }
                    className="lp-btn-primary inline-flex min-h-10 items-center rounded-md px-3.5 text-[13px] font-semibold disabled:opacity-50"
                  >
                    Verify readiness
                  </button>
                </div>
              </div>
            )}

            {actionMsg && (
              <div
                role={actionMsg.tone === 'err' ? 'alert' : 'status'}
                className={`mt-3 rounded-md border px-3 py-2 text-[13px] ${
                  actionMsg.tone === 'err'
                    ? 'border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] text-[var(--danger-ink)]'
                    : 'border-[var(--line)] bg-[var(--well)] text-[var(--ink)]'
                }`}
              >
                {actionMsg.text}
              </div>
            )}
          </div>

          {bundle.executions.length > 0 && (
            <section className="lp-sheet overflow-hidden" aria-label="Executions">
              <div className="border-b border-[var(--line)] px-4 py-3 text-[13px] font-semibold text-[var(--ink)]">
                Executions ({bundle.executions.length})
              </div>
              <ul>
                {bundle.executions.map((ex) => (
                  <li
                    key={ex.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2.5 text-[13px] last:border-b-0"
                  >
                    <div>
                      <span className="mono font-medium text-[var(--ink)]">{ex.outcome}</span>{' '}
                      <span className="text-[var(--ink-2)]">
                        ({ex.executorMode}) · corr {ex.correlationId.slice(0, 8)}
                      </span>
                      {ex.externalDeploymentId && (
                        <span className="mono ml-2 text-[12px] text-[var(--ink-2)]">
                          ext:{ex.externalDeploymentId}
                        </span>
                      )}
                      {ex.reconciliationNote && (
                        <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                          Reconciled: {ex.reconciliationNote}
                        </div>
                      )}
                    </div>
                    <span className="mono text-[12px] text-[var(--ink-3)]">{ex.createdAt}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {bundle.readinessChecks.length > 0 && (
            <section className="lp-sheet overflow-hidden" aria-label="Readiness checks">
              <div className="border-b border-[var(--line)] px-4 py-3 text-[13px] font-semibold text-[var(--ink)]">
                Readiness checks ({bundle.readinessChecks.length})
              </div>
              <ul>
                {bundle.readinessChecks.map((rc) => (
                  <li
                    key={rc.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2.5 text-[13px] last:border-b-0"
                  >
                    <div>
                      <span className="mono font-medium text-[var(--ink)]">{rc.classification}</span>{' '}
                      <span className="text-[12.5px] text-[var(--ink-2)]">
                        · {rc.tlsVerified ? 'TLS verified' : 'HTTP loopback / no TLS'}
                      </span>
                      <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">{rc.detail}</div>
                    </div>
                    <span className="mono text-[12px] text-[var(--ink-3)]">{rc.checkedAt}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="lp-sheet overflow-hidden" aria-label="Audit trail">
            <div className="border-b border-[var(--line)] px-4 py-3 text-[13px] font-semibold text-[var(--ink)]">
              Audit trail ({bundle.auditEvents.length})
            </div>
            <ul>
              {bundle.auditEvents.map((ev) => (
                <li
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2.5 text-[13px] last:border-b-0"
                >
                  <span>
                    <span className="mono font-medium text-[var(--ink)]">{ev.eventType}</span>{' '}
                    <span className="text-[var(--ink-2)]">by {ev.actorEmail ?? 'system'}</span>
                  </span>
                  <span className="mono text-[12px] text-[var(--ink-3)]">{ev.createdAt}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </AppShell>
  );
}
