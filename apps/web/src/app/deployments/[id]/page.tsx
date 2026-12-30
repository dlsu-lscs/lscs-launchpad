'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiChevronRight,
  FiInfo,
  FiPauseCircle,
  FiShield,
  FiXCircle,
} from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { CopyButton } from '@/components/CopyButton';
import { LifecycleStepper } from '@/components/LifecycleStepper';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch, ApiError, getSession } from '@/lib/api';
import { formatShortTimestamp, formatTimelineTimestamp } from '@/lib/format';
import type { IntentDetail, ReconcileLookupResult, SessionPrincipal } from '@/lib/api';

export default function DeploymentDetailPage() {
  const params = useParams<{ id: string }>();
  const [bundle, setBundle] = useState<IntentDetail | null>(null);
  const [principal, setPrincipal] = useState<SessionPrincipal | null>(null);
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
      if (sess?.principal) setPrincipal(sess.principal);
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

  const intent = bundle?.intent;
  const isSelfRequester = Boolean(
    principal && intent && principal.email.toLowerCase() === intent.requestedByEmail.toLowerCase()
  );

  // Determine the calm primary emphasis strictly from authoritative server state
  const primaryAction: 'preflight' | 'approve' | 'dispatch' | 'reconcile' | 'readiness' | 'none' = !intent
    ? 'none'
    : intent.status === 'pending_review'
      ? intent.preflightPassedAt
        ? 'approve'
        : 'preflight'
      : intent.status === 'approved'
        ? isDisabled
          ? 'none'
          : 'dispatch'
        : intent.status === 'unknown_reconcile'
          ? 'reconcile'
          : intent.status === 'dispatching'
            ? 'readiness'
            : 'none';

  const guidanceText = !intent
    ? ''
    : intent.status === 'verified_ready'
      ? 'Deployment verified. Service identity, revision, and readiness passed; single-writer slot is released.'
      : intent.status === 'rejected'
        ? 'This deployment intent was rejected and cannot be dispatched.'
        : intent.status === 'failed'
          ? 'Execution was confirmed failed. Create a new deployment intent to retry.'
          : intent.status === 'unknown_reconcile'
            ? 'Dispatch outcome is uncertain. Query executor history before reconciling the single-writer slot.'
            : intent.status === 'dispatching'
              ? 'Run independent readiness verification to confirm service identity and revision.'
              : intent.status === 'approved'
                ? isDisabled
                  ? 'Approved and locked. Automated dispatch is held under the active security hold.'
                  : 'Exact intent hash approved. Ready for governed dispatch.'
                : !intent.preflightPassedAt
                  ? 'Run preflight checks to confirm configuration keys and route eligibility before approval.'
                  : isSelfRequester
                    ? 'Awaiting independent reviewer approval. Self-approval is blocked server-side.'
                    : 'Preflight passed. Review the exact commit SHA and approve to unlock dispatch.';

  const btnPrimary =
    'lp-btn-primary inline-flex min-h-10 items-center rounded-md px-3.5 text-[13px] font-semibold transition-all disabled:opacity-50';
  const btnSecondary =
    'inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--hover)] active:translate-y-px disabled:opacity-50';

  return (
    <AppShell
      title={intent ? `Intent ${intent.commitSha.slice(0, 7)}` : 'Deployment'}
      breadcrumbs={[
        { label: 'Deployments', href: '/deployments' },
        { label: intent ? `${intent.serviceId} · ${intent.commitSha.slice(0, 7)}` : params.id.slice(0, 8) },
      ]}
    >
      {loading && (
        <div className="space-y-4" role="status" aria-live="polite">
          <span className="sr-only">Loading intent…</span>
          <div className="h-8 w-64 rounded bg-[var(--well)]" />
          <div className="h-16 rounded border border-[var(--line)] bg-[var(--sheet)]" />
          <div className="h-44 rounded-lg border border-[var(--line)] bg-[var(--sheet)]" />
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load deployment</div>
          <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
          <Link
            href="/deployments"
            className="mt-4 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)]"
          >
            Back to Deployments
          </Link>
        </div>
      )}

      {!loading && bundle && intent && (
        <div className="space-y-7">
          {/* Header & Identity */}
          <div className="space-y-4 border-b border-[var(--line)] pb-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-[var(--ink)]">
                    {intent.summary}
                  </h1>
                  <StatusPill status={intent.status} />
                </div>
                <p className="mt-1.5 text-[13px] text-[var(--ink-2)]">
                  <Link
                    href={`/services/${intent.serviceId}`}
                    className="mono font-medium text-[var(--ink)] hover:underline"
                  >
                    {intent.serviceId}
                  </Link>{' '}
                  · <span className="capitalize">{intent.environment}</span> ·{' '}
                  <span className="mono">rev {intent.commitSha.slice(0, 7)}</span> · Requested{' '}
                  <span className="tabular-nums" title={intent.createdAt}>
                    {formatShortTimestamp(intent.createdAt)}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--well)] px-2.5 py-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                  Hash
                </span>
                <span className="mono text-[12px] text-[var(--ink)]">
                  {intent.intentSha256.slice(0, 12)}…
                </span>
                <CopyButton value={intent.intentSha256} label="intent SHA-256" />
              </div>
            </div>

            {/* Authoritative 5-stage lifecycle rail */}
            <LifecycleStepper
              intent={intent}
              executions={bundle.executions}
              executorMode={executorMode}
            />
          </div>

          {/* Workflow Actions & Role-Aware Next Step */}
          <section className="lp-sheet p-5" aria-labelledby="workflow-actions-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="workflow-actions-heading" className="text-[14px] font-semibold text-[var(--ink)]">
                  Workflow actions
                </h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">
                  {isDokploy
                    ? 'Dokploy executor active — immutable digest and HTTPS readiness enforced.'
                    : isDisabled
                      ? 'Dokploy security hold active — preflight, review, and audit remain available.'
                      : 'Fixture executor active — zero live infrastructure calls.'}
                </p>
              </div>
            </div>

            {/* Calm contextual guidance bar */}
            <div className="mt-3.5 flex items-start gap-2.5 rounded-md border border-[var(--line)] bg-[var(--well)] px-3.5 py-2.5 text-[13px] text-[var(--ink-2)]">
              <FiInfo className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
              <span>{guidanceText}</span>
            </div>

            {isDisabled && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--attn-border)] bg-[var(--attn-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--attn-ink)]"
              >
                <FiPauseCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Automated deployment dispatch and reconciliation are disabled under the active Dokploy security hold. Preflight, approval, and audit records remain available; dispatch-dependent readiness transitions remain held.
                </span>
              </div>
            )}

            {unmappedTarget && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--danger-ink)]"
              >
                <FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Dispatch blocked: service <span className="mono">{intent.serviceId}</span> has no trusted Dokploy applicationId mapping.
                </span>
              </div>
            )}

            {requiredKeys.length > 0 && (
              <div
                role="group"
                aria-labelledby="preflight-keys-label"
                className="mt-3.5 rounded-md border border-[var(--line)] bg-[var(--canvas)] p-3"
              >
                <div
                  id="preflight-keys-label"
                  className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]"
                >
                  Preflight config key names present (values never read)
                </div>
                <div className="mt-2 flex flex-wrap gap-4">
                  {requiredKeys.map((key) => (
                    <label key={key} className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--ink)]">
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

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction('Preflight', `/api/v1/intents/${intent.id}/preflight`, {
                    presentConfigKeys: selectedConfigKeys,
                  })
                }
                className={primaryAction === 'preflight' ? btnPrimary : btnSecondary}
              >
                Run preflight
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction('Approve', `/api/v1/intents/${intent.id}/approve`, {
                    expectedIntentSha256: intent.intentSha256,
                    rationale: isDokploy || isDisabled
                      ? 'Reviewed exact commit SHA and artifact digest.'
                      : 'Reviewed exact commit SHA in nonprod portal.',
                  })
                }
                className={primaryAction === 'approve' ? btnPrimary : btnSecondary}
              >
                Approve exact intent
              </button>
              <button
                type="button"
                disabled={busy || unmappedTarget || isDisabled}
                onClick={() =>
                  void runAction(
                    isDokploy ? 'Dispatch to Dokploy' : 'Dispatch (fixture)',
                    `/api/v1/intents/${intent.id}/dispatch`,
                    isDokploy ? {} : { simulateOutcome: 'ok' }
                  )
                }
                className={primaryAction === 'dispatch' ? btnPrimary : btnSecondary}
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
                      `/api/v1/intents/${intent.id}/dispatch`,
                      { simulateOutcome: 'timeout' }
                    )
                  }
                  className="inline-flex min-h-10 items-center rounded-md border border-[var(--attn-border)] bg-[var(--attn-bg)] px-3.5 text-[13px] font-semibold text-[var(--attn-ink)] transition-colors hover:brightness-95 active:translate-y-px disabled:opacity-50"
                >
                  Simulate timeout (fixture)
                </button>
              )}
            </div>

            {intent.status === 'unknown_reconcile' && (
              <div className="lp-animate-in mt-4 rounded-md border border-[var(--attn-border)] bg-[var(--attn-bg)] p-4">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--attn-ink)]">
                  <FiAlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Reconciliation required — blind retry blocked</span>
                </div>
                <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                  Previous dispatch timed out or returned an ambiguous status. Query executor history before reconciling the single-writer slot.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || unmappedTarget || isDisabled}
                    onClick={() => void handleReconcileLookup()}
                    className={btnSecondary}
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
                      className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px] text-[var(--ink)]"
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
                      className="mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[13px] text-[var(--ink)]"
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || isDisabled || (isDokploy && !reconcileExternalId.trim())}
                    onClick={() =>
                      void runAction('Reconcile (confirmed running)', `/api/v1/intents/${intent.id}/reconcile`, {
                        resolution: 'confirmed_running',
                        ...(reconcileExternalId.trim() ? { externalDeploymentId: reconcileExternalId.trim() } : {}),
                        note: reconcileNote.trim(),
                      })
                    }
                    className={btnPrimary}
                  >
                    Confirm running
                  </button>
                  <button
                    type="button"
                    disabled={busy || isDisabled}
                    onClick={() =>
                      void runAction('Reconcile (confirmed failed)', `/api/v1/intents/${intent.id}/reconcile`, {
                        resolution: 'confirmed_failed',
                        note: reconcileNote.trim(),
                      })
                    }
                    className={btnSecondary}
                  >
                    Confirm failed
                  </button>
                </div>
              </div>
            )}

            {intent.status === 'dispatching' && (
              <div className="lp-animate-in mt-4 rounded-md border border-[var(--hist-border)] bg-[var(--hist-bg)] p-4">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink)]">
                  <FiShield className="h-4 w-4 shrink-0 text-[var(--hist-ink)]" aria-hidden="true" />
                  <span>Independent readiness verification</span>
                </div>
                <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                  Checks TLS, JSON readiness payload, service identity, expected commit revision{intent.artifactDigest ? ', and artifact digest' : ''} before releasing the single-writer slot.
                </p>
                <div className="mt-3 flex flex-wrap items-end gap-2">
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
                        className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px] text-[var(--ink)]"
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
                        `/api/v1/intents/${intent.id}/verify-readiness`,
                        readinessOverrideAllowed && targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}
                      )
                    }
                    className={btnPrimary}
                  >
                    Verify readiness
                  </button>
                </div>
              </div>
            )}

            {actionMsg && (
              <div
                role={actionMsg.tone === 'err' ? 'alert' : 'status'}
                className={`lp-animate-in mt-3.5 flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-[13px] ${
                  actionMsg.tone === 'err'
                    ? 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]'
                    : 'border-[var(--ready-border)] bg-[var(--ready-bg)] text-[var(--ready-ink)]'
                }`}
              >
                {actionMsg.tone === 'err' ? (
                  <FiXCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <FiCheckCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{actionMsg.text}</span>
              </div>
            )}
          </section>

          {/* Specification & Cryptographic Identity Strip (hairline, zero nested cards) */}
          <section aria-labelledby="spec-heading">
            <h2
              id="spec-heading"
              className="border-b border-[var(--ink)] pb-2 text-[13px] font-semibold tracking-[-0.01em] text-[var(--ink)]"
            >
              Intent specification
            </h2>
            <dl className="grid grid-cols-1 divide-y divide-[var(--line)] border-b border-[var(--line)] text-[13px] sm:grid-cols-2 lg:grid-cols-4 sm:divide-y-0 sm:gap-x-6">
              <div className="py-3.5 sm:border-b sm:border-[var(--line)] lg:border-b-0">
                <dt className="text-[11.5px] font-medium text-[var(--ink-3)]">Commit SHA</dt>
                <dd className="mt-1 flex items-center justify-between gap-2">
                  <span className="mono truncate text-[12.5px] text-[var(--ink)]" title={intent.commitSha}>
                    {intent.commitSha.slice(0, 12)}…
                  </span>
                  <CopyButton value={intent.commitSha} label="commit SHA" />
                </dd>
              </div>
              <div className="py-3.5 sm:border-b sm:border-[var(--line)] lg:border-b-0">
                <dt className="text-[11.5px] font-medium text-[var(--ink-3)]">Artifact digest</dt>
                <dd className="mt-1 flex items-center justify-between gap-2">
                  <span
                    className="mono truncate text-[12.5px] text-[var(--ink)]"
                    title={intent.artifactDigest ?? 'None provided'}
                  >
                    {intent.artifactDigest ? `${intent.artifactDigest.slice(0, 18)}…` : 'None'}
                  </span>
                  {intent.artifactDigest && (
                    <CopyButton value={intent.artifactDigest} label="artifact digest" />
                  )}
                </dd>
              </div>
              <div className="py-3.5">
                <dt className="text-[11.5px] font-medium text-[var(--ink-3)]">Requester</dt>
                <dd className="mt-1 truncate text-[13px] text-[var(--ink)]" title={intent.requestedByEmail}>
                  {intent.requestedByEmail}
                </dd>
              </div>
              <div className="py-3.5">
                <dt className="text-[11.5px] font-medium text-[var(--ink-3)]">Approved by</dt>
                <dd className="mt-1 truncate text-[13px] text-[var(--ink)]" title={intent.approvedByEmail ?? ''}>
                  {intent.approvedByEmail ?? 'Pending review'}
                </dd>
              </div>
            </dl>
          </section>

          {/* Executions */}
          {bundle.executions.length > 0 && (
            <section aria-label="Executions">
              <h2 className="border-b border-[var(--ink)] pb-2 text-[13px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                Executions ({bundle.executions.length})
              </h2>
              <ul>
                {bundle.executions.map((ex) => (
                  <li
                    key={ex.id}
                    className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] px-1 py-3.5 text-[13px]"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mono font-semibold text-[var(--ink)]">{ex.outcome}</span>
                        <span className="text-[12px] text-[var(--ink-3)]">
                          ({ex.executorMode})
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="mono text-[12px] text-[var(--ink-2)]">
                            corr {ex.correlationId.slice(0, 8)}
                          </span>
                          <CopyButton value={ex.correlationId} label="correlation ID" />
                        </span>
                        {ex.externalDeploymentId && (
                          <span className="mono text-[12px] text-[var(--ink-2)]">
                            ext:{ex.externalDeploymentId}
                          </span>
                        )}
                      </div>
                      {ex.reconciliationNote && (
                        <div className="text-[12px] text-[var(--ink-2)]">
                          Reconciled: {ex.reconciliationNote}
                        </div>
                      )}
                      {ex.errorSummary && (
                        <div className="text-[12px] text-[var(--danger-ink)]">
                          {ex.errorCode ? `${ex.errorCode}: ` : ''}{ex.errorSummary}
                        </div>
                      )}
                    </div>
                    <span
                      className="mono shrink-0 text-[12px] text-[var(--ink-3)] tabular-nums"
                      title={ex.createdAt}
                    >
                      {formatTimelineTimestamp(ex.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Readiness checks */}
          {bundle.readinessChecks.length > 0 && (
            <section aria-label="Readiness checks">
              <h2 className="border-b border-[var(--ink)] pb-2 text-[13px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                Readiness checks ({bundle.readinessChecks.length})
              </h2>
              <ul>
                {bundle.readinessChecks.map((rc) => {
                  const ok = rc.classification === 'verified_ready';
                  return (
                    <li
                      key={rc.id}
                      className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] px-1 py-3.5 text-[13px]"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {ok ? (
                            <FiCheckCircle className="h-3.5 w-3.5 shrink-0 text-[var(--ready-ink)]" aria-hidden="true" />
                          ) : (
                            <FiAlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--attn-ink)]" aria-hidden="true" />
                          )}
                          <span className="mono font-semibold text-[var(--ink)]">{rc.classification}</span>
                          <span className="text-[12px] text-[var(--ink-3)]">
                            · {rc.tlsVerified ? 'TLS verified' : 'HTTP loopback / no TLS'}
                            {rc.httpStatus !== null ? ` · HTTP ${rc.httpStatus}` : ''}
                          </span>
                        </div>
                        <div className="text-[12.5px] text-[var(--ink-2)]">{rc.detail}</div>
                      </div>
                      <span
                        className="mono shrink-0 text-[12px] text-[var(--ink-3)] tabular-nums"
                        title={rc.checkedAt}
                      >
                        {formatTimelineTimestamp(rc.checkedAt)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Chronological Audit Trail */}
          <section aria-label="Audit trail">
            <h2 className="border-b border-[var(--ink)] pb-2 text-[13px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
              Audit trail ({bundle.auditEvents.length})
            </h2>
            <ol className="relative border-l border-[var(--line)] pl-5 ml-2 mt-3 space-y-3">
              {bundle.auditEvents.map((ev) => {
                const hasMeta = ev.metadata && Object.keys(ev.metadata).length > 0;
                return (
                  <li key={ev.id} className="relative">
                    <span
                      aria-hidden="true"
                      className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full border border-[var(--sheet)] bg-[var(--ink-3)]"
                    />
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                      <div className="min-w-0">
                        <span className="mono font-medium text-[var(--ink)]">{ev.eventType}</span>{' '}
                        <span className="text-[var(--ink-2)]">by {ev.actorEmail ?? 'system'}</span>
                      </div>
                      <span
                        className="mono shrink-0 text-[11.5px] text-[var(--ink-3)] tabular-nums"
                        title={ev.createdAt}
                      >
                        {formatTimelineTimestamp(ev.createdAt)}
                      </span>
                    </div>
                    {hasMeta && (
                      <details className="lp-disclosure mt-1">
                        <summary className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] text-[var(--ink-3)] hover:text-[var(--ink)]">
                          <FiChevronRight
                            className="lp-disclosure-chevron h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span>Event details</span>
                        </summary>
                        <pre className="mono mt-1.5 overflow-x-auto rounded border border-[var(--line)] bg-[var(--well)] p-2.5 text-[11.5px] text-[var(--ink-2)]">
                          {JSON.stringify(ev.metadata, null, 2)}
                        </pre>
                      </details>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      )}
    </AppShell>
  );
}
