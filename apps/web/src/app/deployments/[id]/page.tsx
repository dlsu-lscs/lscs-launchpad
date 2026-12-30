'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiChevronLeft,
  FiChevronRight,
  FiInfo,
  FiLock,
  FiShield,
  FiXCircle,
} from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { CopyButton } from '@/components/CopyButton';
import { LifecycleStepper } from '@/components/LifecycleStepper';
import { StatusMark } from '@/components/StatusMark';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch, ApiError, getSession } from '@/lib/api';
import { COPY, describeAuditEvent } from '@/lib/copy';
import { formatTimelineTimestamp } from '@/lib/format';
import type { IntentDetail, ReconcileLookupResult, SessionPrincipal } from '@/lib/api';

export default function DeploymentDetailPage() {
  const params = useParams<{ id: string }>();
  const [bundle, setBundle] = useState<IntentDetail | null>(null);
  const [principal, setPrincipal] = useState<SessionPrincipal | null>(null);
  const [sessionMode, setSessionMode] = useState<'fixture' | 'core-v3' | null>(null);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled' | 'unknown'>('unknown');
  const [readinessOverrideAllowed, setReadinessOverrideAllowed] = useState(false);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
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
    setSessionUnavailable(false);
    try {
      const [data, sess] = await Promise.all([
        apiFetch<IntentDetail>(`/api/v1/intents/${encodeURIComponent(params.id)}`),
        getSession().catch(() => null),
      ]);
      setBundle(data);
      const validSess = Boolean(sess?.authenticated && sess.principal && sess.executorMode);
      const resolvedMode: 'fixture' | 'dokploy' | 'disabled' | 'unknown' = validSess
        ? sess!.executorMode!
        : 'unknown';
      setPrincipal(validSess ? sess!.principal : null);
      setSessionMode(validSess ? sess!.mode : null);
      setExecutorMode(resolvedMode);
      setReadinessOverrideAllowed(validSess ? Boolean(sess!.readinessOverrideAllowed) : false);
      setSessionUnavailable(!validSess);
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
  const isUnknownMode = executorMode === 'unknown';
  const unmappedTarget = isDokploy && bundle?.targetMapped === false;
  const requiredKeys = bundle?.service?.requiredConfigKeys ?? [];
  const selectedConfigKeys = requiredKeys.filter((k) => presentKeys[k]);

  const intent = bundle?.intent;
  const isSelfRequester = Boolean(
    principal && intent && principal.email.toLowerCase() === intent.requestedByEmail.toLowerCase()
  );
  const isTerminalState = Boolean(
    intent && (intent.status === 'verified_ready' || intent.status === 'rejected' || intent.status === 'failed')
  );
  const canRunPreflight = Boolean(
    principal &&
      (principal.launchpadRoles.includes('requester') || principal.launchpadRoles.includes('admin'))
  );
  const canOperateRelease = Boolean(
    principal &&
      (principal.launchpadRoles.includes('reviewer') || principal.launchpadRoles.includes('admin'))
  );
  // In nonproduction fixture mode, keep Approve available during pending_review so E2E proves server-side SELF_APPROVAL_DENIED.
  const showApproveAction = Boolean(
    principal &&
      !isTerminalState &&
      (canOperateRelease || (sessionMode === 'fixture' && intent?.status === 'pending_review'))
  );

  const primaryAction: 'preflight' | 'approve' | 'dispatch' | 'reconcile' | 'readiness' | 'none' = !intent || isUnknownMode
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
      ? 'Readiness verified for this observed service and revision. Active release lock is cleared for future requests.'
      : intent.status === 'rejected'
        ? 'This request was rejected and cannot be dispatched.'
        : intent.status === 'failed'
          ? 'Execution was confirmed failed. Submit a new deployment request to retry.'
          : intent.status === 'unknown_reconcile'
            ? 'Dispatch outcome is uncertain. Query executor history before reconciling the request.'
            : intent.status === 'dispatching'
              ? 'Run independent readiness verification to confirm the observed service identity and revision.'
              : intent.status === 'approved'
                ? isDisabled
                  ? COPY.hold.approvedNote
                  : 'Exact request hash approved. Ready for governed dispatch.'
                : !intent.preflightPassedAt
                  ? 'Run preflight checks to verify configuration key names and route eligibility before approval.'
                  : isSelfRequester
                    ? 'Awaiting an independent reviewer. Self-approval is blocked server-side.'
                    : 'Preflight passed. Review the full commit SHA and image digest before approving.';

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
      <Link
        href="/deployments"
        className="mb-4 inline-flex items-center gap-1 text-[13.5px] text-[var(--ink-2)] transition-colors hover:text-[var(--ink)]"
      >
        <FiChevronLeft className="h-4 w-4" aria-hidden="true" />
        Deployments
      </Link>

      {loading && (
        <div className="space-y-4" role="status" aria-live="polite">
          <span className="sr-only">Loading deployment request…</span>
          <div className="h-10 w-64 rounded bg-[var(--well)]" />
          <div className="h-36 rounded-xl border border-[var(--line)] bg-[var(--sheet)]" />
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_340px]">
            <div className="h-72 rounded-xl border border-[var(--line)] bg-[var(--sheet)]" />
            <div className="h-72 rounded-xl border border-[var(--line)] bg-[var(--sheet)]" />
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet rounded-xl p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">
            Could not load deployment
          </div>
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
        <div className="space-y-6">
          {/* Header */}
          <div>
            <h1 className="text-[28px] font-semibold leading-[1.12] tracking-[-0.03em] text-[var(--ink)] sm:text-[34px]">
              {intent.summary}
            </h1>
            <p className="mt-2 text-[14px] text-[var(--ink-2)]">
              <Link
                href={`/services/${intent.serviceId}`}
                className="font-medium text-[var(--ink)] hover:underline"
              >
                {bundle.service?.name ?? intent.serviceId}
              </Link>{' '}
              · <span className="capitalize">{intent.environment}</span> ·{' '}
              <span className="mono text-[13px]">rev {intent.commitSha.slice(0, 7)}</span>
            </p>
          </div>

          {/* Release progress card (V2 layout with connected StatusMark nodes) */}
          <section
            aria-label="Release progress overview"
            className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]"
          >
            <div className="px-5 py-6 md:px-7">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                  Release progress
                </h2>
                <StatusPill status={intent.status} />
              </div>
              <LifecycleStepper
                intent={intent}
                executions={bundle.executions}
                executorMode={executorMode}
              />
            </div>

            {isDisabled ? (
              <div
                role="alert"
                className="flex items-start gap-3 border-t border-[var(--line)] bg-[var(--well)]/80 px-5 py-4 md:px-7"
              >
                <FiLock className="mt-0.5 h-5 w-5 shrink-0 text-[var(--attn-ink)]" aria-hidden="true" />
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--ink)]">
                    {COPY.hold.bannerTitle}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--ink-2)]">
                    {COPY.hold.actionHoldNotice}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 border-t border-[var(--line)] bg-[var(--well)]/70 px-5 py-3.5 text-[13px] text-[var(--ink-2)] md:px-7">
                <FiInfo className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
                <span>{guidanceText}</span>
              </div>
            )}
          </section>

          {/* Two-column body: Actions + Activity/Evidence | Full Request details */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.45fr)_340px]">
            <div className="space-y-5">
              {/* Workflow actions */}
              <section
                className="rounded-xl border border-[var(--line)] bg-[var(--sheet)] p-5 md:p-6"
                aria-labelledby="workflow-actions-heading"
              >
                <h2
                  id="workflow-actions-heading"
                  className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
                >
                  Workflow actions
                </h2>
                <p className="mt-1 text-[13px] text-[var(--ink-2)]">
                  {isUnknownMode
                    ? 'Deployment session or executor status could not be verified.'
                    : isDokploy
                      ? 'Immutable digest and HTTPS readiness verification are enforced before completing the release.'
                      : isDisabled
                        ? 'Preflight checks and independent review remain available while dispatch is held.'
                        : 'Fixture executor active — zero live infrastructure calls.'}
                </p>

                {sessionUnavailable && (
                  <div
                    role="alert"
                    className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--danger-ink)]"
                  >
                    <FiXCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{COPY.auth.sessionUnavailable}</span>
                  </div>
                )}

                {unmappedTarget && (
                  <div
                    role="alert"
                    className="mt-3 flex items-start gap-2.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--danger-ink)]"
                  >
                    <FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Dispatch blocked: service <span className="mono">{intent.serviceId}</span> has no trusted target application mapping in Dokploy.
                    </span>
                  </div>
                )}

                {!sessionUnavailable && !isTerminalState && requiredKeys.length > 0 && canRunPreflight && (
                  <div
                    role="group"
                    aria-labelledby="preflight-keys-label"
                    className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--well)]/60 p-3.5"
                  >
                    <div
                      id="preflight-keys-label"
                      className="text-[12px] font-medium text-[var(--ink-2)]"
                    >
                      Preflight configuration key names present (values never read)
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-4">
                      {requiredKeys.map((key) => (
                        <label
                          key={key}
                          className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--ink)]"
                        >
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

                {isTerminalState ? (
                  <p className="mt-4 text-[13px] text-[var(--ink-2)]">
                    No further workflow actions are required for this{' '}
                    {intent.status === 'verified_ready' ? 'verified' : intent.status} request.
                  </p>
                ) : !sessionUnavailable ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {canRunPreflight && (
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
                    )}
                    {showApproveAction && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction('Approve', `/api/v1/intents/${intent.id}/approve`, {
                            expectedIntentSha256: intent.intentSha256,
                            rationale:
                              isDokploy || isDisabled
                                ? 'Reviewed exact commit SHA and artifact digest.'
                                : 'Reviewed exact commit SHA in nonprod portal.',
                          })
                        }
                        className={primaryAction === 'approve' ? btnPrimary : btnSecondary}
                      >
                        Approve exact intent
                      </button>
                    )}
                    {canOperateRelease && (
                      <button
                        type="button"
                        disabled={busy || unmappedTarget || isDisabled || isUnknownMode}
                        onClick={() =>
                          void runAction(
                            isDokploy ? 'Dispatch to Dokploy' : 'Dispatch (fixture)',
                            `/api/v1/intents/${intent.id}/dispatch`,
                            isDokploy ? {} : { simulateOutcome: 'ok' }
                          )
                        }
                        className={primaryAction === 'dispatch' ? btnPrimary : btnSecondary}
                      >
                        {isDokploy
                          ? 'Dispatch to Dokploy'
                          : isDisabled
                            ? 'Dispatch held (security hold)'
                            : 'Dispatch (fixture)'}
                      </button>
                    )}
                    {canOperateRelease &&
                      executorMode === 'fixture' &&
                      process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' && (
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
                ) : null}

                {!sessionUnavailable && !isTerminalState && !canOperateRelease && (
                  <p className="mt-3 text-[12.5px] text-[var(--ink-3)]">
                    Approval, dispatch, reconciliation, and readiness verification require an independent reviewer or admin role.
                  </p>
                )}

                {!sessionUnavailable && canOperateRelease && intent.status === 'unknown_reconcile' && (
                  <div className="lp-animate-in mt-4 rounded-lg border border-[var(--attn-border)] bg-[var(--attn-bg)] p-4">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--attn-ink)]">
                      <FiAlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Reconciliation required before retrying dispatch</span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                      Previous dispatch timed out or returned an ambiguous status. Query executor history before reconciling this request.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy || unmappedTarget || isDisabled || isUnknownMode}
                        onClick={() => void handleReconcileLookup()}
                        className={btnSecondary}
                      >
                        {isDokploy
                          ? 'Query Dokploy history'
                          : isDisabled
                            ? 'History lookup held'
                            : 'Query fixture history'}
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
                        <label
                          htmlFor="reconcileExternalId"
                          className="block text-[12px] font-semibold text-[var(--ink)]"
                        >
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
                        <label
                          htmlFor="reconcileNote"
                          className="block text-[12px] font-semibold text-[var(--ink)]"
                        >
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
                        disabled={busy || isDisabled || isUnknownMode || (isDokploy && !reconcileExternalId.trim())}
                        onClick={() =>
                          void runAction(
                            'Reconcile (confirmed running)',
                            `/api/v1/intents/${intent.id}/reconcile`,
                            {
                              resolution: 'confirmed_running',
                              ...(reconcileExternalId.trim()
                                ? { externalDeploymentId: reconcileExternalId.trim() }
                                : {}),
                              note: reconcileNote.trim(),
                            }
                          )
                        }
                        className={btnPrimary}
                      >
                        Confirm running
                      </button>
                      <button
                        type="button"
                        disabled={busy || isDisabled || isUnknownMode}
                        onClick={() =>
                          void runAction(
                            'Reconcile (confirmed failed)',
                            `/api/v1/intents/${intent.id}/reconcile`,
                            {
                              resolution: 'confirmed_failed',
                              note: reconcileNote.trim(),
                            }
                          )
                        }
                        className={btnSecondary}
                      >
                        Confirm failed
                      </button>
                    </div>
                  </div>
                )}

                {!sessionUnavailable && canOperateRelease && intent.status === 'dispatching' && (
                  <div className="lp-animate-in mt-4 rounded-lg border border-[var(--hist-border)] bg-[var(--hist-bg)] p-4">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink)]">
                      <FiShield className="h-4 w-4 shrink-0 text-[var(--hist-ink)]" aria-hidden="true" />
                      <span>Independent readiness verification</span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                      Checks TLS, JSON readiness payload, service identity, expected commit revision
                      {intent.artifactDigest ? ', and artifact digest' : ''} before marking this request ready.
                    </p>
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      {readinessOverrideAllowed ? (
                        <div className="min-w-[240px] flex-1">
                          <label
                            htmlFor="targetUrl"
                            className="block text-[12px] font-semibold text-[var(--ink)]"
                          >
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
                            https://{bundle.service.fqdnPolicy}
                            {bundle.service.readinessPath}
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
                            readinessOverrideAllowed && targetUrl.trim()
                              ? { targetUrl: targetUrl.trim() }
                              : {}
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

              {/* Release activity & evidence card */}
              <section
                aria-label="Release activity"
                className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]"
              >
                <div className="px-5 py-4 md:px-6">
                  <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                    Release activity
                  </h2>
                </div>

                {/* Human-readable event feed from real server auditEvents */}
                <ul className="border-y border-[var(--line)]">
                  {[...bundle.auditEvents].reverse().map((ev) => {
                    const desc = describeAuditEvent(ev.eventType);
                    return (
                      <li
                        key={ev.id}
                        className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-5 py-3.5 last:border-b-0 md:px-6"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="mt-0.5 shrink-0">
                            {desc.tone === 'done' ? (
                              <StatusMark status="done" size={18} />
                            ) : desc.tone === 'failed' ? (
                              <StatusMark status="failed" size={18} />
                            ) : desc.tone === 'warn' ? (
                              <FiAlertTriangle className="h-[18px] w-[18px] text-[var(--attn-ink)]" aria-hidden="true" />
                            ) : (
                              <FiInfo className="h-[18px] w-[18px] text-[var(--hist-ink)]" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium text-[var(--ink)]">
                              {desc.title}
                            </div>
                            <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                              {ev.actorEmail ?? 'system'} · {desc.subtitle}
                            </div>
                          </div>
                        </div>
                        <span
                          className="mono hidden shrink-0 text-[11.5px] text-[var(--ink-3)] tabular-nums sm:inline"
                          title={ev.createdAt}
                        >
                          {formatTimelineTimestamp(ev.createdAt)}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                {/* Executions summary */}
                {bundle.executions.length > 0 && (
                  <div className="border-b border-[var(--line)] px-5 py-4 md:px-6">
                    <h3 className="text-[13.5px] font-semibold text-[var(--ink)]">
                      Executions ({bundle.executions.length})
                    </h3>
                    <ul className="mt-2.5 space-y-2.5">
                      {bundle.executions.map((ex) => (
                        <li key={ex.id} className="text-[12.5px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="mono font-semibold text-[var(--ink)]">{ex.outcome}</span>
                            <span className="text-[var(--ink-3)]">({ex.executorMode})</span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="mono text-[var(--ink-2)]">
                                corr {ex.correlationId.slice(0, 8)}
                              </span>
                              <CopyButton value={ex.correlationId} label="correlation ID" />
                            </span>
                            {ex.externalDeploymentId && (
                              <span className="mono text-[var(--ink-2)]">
                                ext:{ex.externalDeploymentId}
                              </span>
                            )}
                          </div>
                          {ex.reconciliationNote && (
                            <div className="mt-0.5 text-[var(--ink-2)]">
                              Reconciled: {ex.reconciliationNote}
                            </div>
                          )}
                          {ex.errorSummary && (
                            <div className="mt-0.5 text-[var(--danger-ink)]">
                              {ex.errorCode ? `${ex.errorCode}: ` : ''}
                              {ex.errorSummary}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Readiness checks summary */}
                {bundle.readinessChecks.length > 0 && (
                  <div className="border-b border-[var(--line)] px-5 py-4 md:px-6">
                    <h3 className="text-[13.5px] font-semibold text-[var(--ink)]">
                      Readiness checks ({bundle.readinessChecks.length})
                    </h3>
                    <ul className="mt-2.5 space-y-2.5">
                      {bundle.readinessChecks.map((rc) => {
                        const ok = rc.classification === 'verified_ready';
                        return (
                          <li key={rc.id} className="text-[12.5px]">
                            <div className="flex flex-wrap items-center gap-2">
                              {ok ? (
                                <FiCheckCircle
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--ready-ink)]"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FiAlertTriangle
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--attn-ink)]"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="mono font-semibold text-[var(--ink)]">
                                {rc.classification}
                              </span>
                              <span className="text-[var(--ink-3)]">
                                · {rc.tlsVerified ? 'HTTPS verified' : 'Local HTTP verification'}
                                {rc.httpStatus !== null ? ` · HTTP ${rc.httpStatus}` : ''}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[var(--ink-2)]">{rc.detail}</div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Technical audit evidence disclosure (preserves raw event codes for diagnostics & E2E) */}
                <details className="lp-disclosure px-5 py-3 md:px-6" open>
                  <summary className="flex cursor-pointer items-center justify-between py-1 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]">
                    <span>Technical audit evidence ({bundle.auditEvents.length})</span>
                    <FiChevronRight
                      className="lp-disclosure-chevron h-4 w-4 shrink-0 text-[var(--ink-3)]"
                      aria-hidden="true"
                    />
                  </summary>
                  <pre className="mono mt-2.5 mb-2 overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--well)] p-3 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                    {bundle.auditEvents
                      .map(
                        (ev) =>
                          `${ev.createdAt}  ${ev.eventType}  by ${ev.actorEmail ?? 'system'}`
                      )
                      .join('\n')}
                  </pre>
                </details>
              </section>
            </div>

            {/* Right: Request details card with FULL untruncated immutable identifiers */}
            <aside
              className="self-start rounded-xl border border-[var(--line)] bg-[var(--sheet)] p-5 sm:p-6"
              aria-label="Request details"
            >
              <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                Request details
              </h2>
              <dl className="mt-4 divide-y divide-[var(--line)] text-[13px]">
                <div className="pb-3">
                  <dt className="mb-1 text-[12px] text-[var(--ink-3)]">Requester</dt>
                  <dd className="break-all font-medium text-[var(--ink)]">
                    {intent.requestedByEmail}
                  </dd>
                </div>
                <div className="py-3">
                  <dt className="mb-1 text-[12px] text-[var(--ink-3)]">Approved by</dt>
                  <dd className="break-all font-medium text-[var(--ink)]">
                    {intent.approvedByEmail ?? 'Pending review'}
                  </dd>
                </div>
                <div className="py-3">
                  <dt className="mb-1.5 flex items-center justify-between gap-2 text-[12px] text-[var(--ink-3)]">
                    <span>Commit SHA</span>
                    <CopyButton value={intent.commitSha} label="commit SHA" />
                  </dt>
                  <dd className="mono break-all text-[12px] leading-relaxed text-[var(--ink)]">
                    {intent.commitSha}
                  </dd>
                </div>
                <div className="py-3">
                  <dt className="mb-1.5 flex items-center justify-between gap-2 text-[12px] text-[var(--ink-3)]">
                    <span>Container image digest</span>
                    {intent.artifactDigest && (
                      <CopyButton value={intent.artifactDigest} label="artifact digest" />
                    )}
                  </dt>
                  <dd className="mono break-all text-[12px] leading-relaxed text-[var(--ink)]">
                    {intent.artifactDigest ?? 'Not provided'}
                  </dd>
                </div>
                <div className="py-3">
                  <dt className="mb-1.5 flex items-center justify-between gap-2 text-[12px] text-[var(--ink-3)]">
                    <span>Intent SHA-256</span>
                    <CopyButton value={intent.intentSha256} label="intent SHA-256" />
                  </dt>
                  <dd className="mono break-all text-[12px] leading-relaxed text-[var(--ink)]">
                    {intent.intentSha256}
                  </dd>
                </div>
                <div className="pt-3">
                  <dt className="mb-1 text-[12px] text-[var(--ink-3)]">Configuration schema</dt>
                  <dd className="mono text-[12.5px] text-[var(--ink)]">
                    {intent.configSchemaVersion}
                  </dd>
                </div>
              </dl>
            </aside>
          </div>
        </div>
      )}
    </AppShell>
  );
}
