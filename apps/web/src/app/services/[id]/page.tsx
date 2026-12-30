'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { FiAlertCircle, FiChevronLeft, FiChevronRight, FiLock, FiX } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch, ApiError, getSession } from '@/lib/api';
import { COPY } from '@/lib/copy';
import { formatShortTimestamp, isValidArtifactDigest, isValidCommitSha } from '@/lib/format';
import type { DeploymentIntent, ServiceItem, SessionPrincipal } from '@/lib/api';

function Fact({ name, value, mono = false }: { name: string; value: string; mono?: boolean }) {
  return (
    <div className="border-b border-[var(--line)] py-3 first:pt-0 last:border-b-0">
      <dt className="mb-1 text-[12px] text-[var(--ink-3)]">{name}</dt>
      <dd
        className={
          mono
            ? 'mono break-all text-[12.5px] leading-relaxed text-[var(--ink)]'
            : 'text-[13.5px] font-medium text-[var(--ink)]'
        }
      >
        {value}
      </dd>
    </div>
  );
}

export default function ServiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [service, setService] = useState<ServiceItem | null>(null);
  const [recentIntents, setRecentIntents] = useState<DeploymentIntent[]>([]);
  const [principal, setPrincipal] = useState<SessionPrincipal | null>(null);
  const [targetMapped, setTargetMapped] = useState<boolean>(true);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled' | 'unknown'>('unknown');
  const [requireDigest, setRequireDigest] = useState<boolean>(true);
  const [sessionUnavailable, setSessionUnavailable] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [commitSha, setCommitSha] = useState('');
  const [artifactDigest, setArtifactDigest] = useState('');
  const [configSchemaVersion, setConfigSchemaVersion] = useState('1.0');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const reviewBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeDialogRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSessionUnavailable(false);
    try {
      const [data, sess, intentsRes] = await Promise.all([
        apiFetch<{ service: ServiceItem; targetMapped?: boolean }>(
          `/api/v1/services/${encodeURIComponent(params.id)}`
        ),
        getSession().catch(() => null),
        apiFetch<{ intents: DeploymentIntent[] }>('/api/v1/intents').catch(() => ({ intents: [] })),
      ]);
      setService(data.service);
      setTargetMapped(data.targetMapped ?? true);
      if (sess?.authenticated && sess.principal && sess.executorMode) {
        setPrincipal(sess.principal);
        setExecutorMode(sess.executorMode);
        setRequireDigest(Boolean(sess.requireArtifactDigest));
      } else {
        setPrincipal(null);
        setExecutorMode('unknown');
        setRequireDigest(true);
        setSessionUnavailable(true);
      }
      const serviceIntents = intentsRes.intents
        .filter((i) => i.serviceId === data.service.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setRecentIntents(serviceIntents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Service not found.');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeReviewModal = useCallback(() => {
    document.querySelector<HTMLElement>('[data-lp-shell-root]')?.removeAttribute('inert');
    document.body.style.overflow = '';
    setReviewOpen(false);
    reviewBtnRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!reviewOpen) return;
    const shellRoot = document.querySelector<HTMLElement>('[data-lp-shell-root]');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    shellRoot?.setAttribute('inert', '');
    closeDialogRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeReviewModal();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      shellRoot?.removeAttribute('inert');
      document.removeEventListener('keydown', onKey);
    };
  }, [reviewOpen, closeReviewModal]);

  const canCreateRequest = Boolean(
    principal &&
      (principal.launchpadRoles.includes('requester') || principal.launchpadRoles.includes('admin'))
  );

  const latestIntent = recentIntents[0] ?? null;

  const shaState = useMemo(() => {
    const v = commitSha.trim();
    if (!v) return null;
    return isValidCommitSha(v) ? 'valid' : 'invalid';
  }, [commitSha]);

  const digestState = useMemo(() => {
    const v = artifactDigest.trim();
    if (!v) return null;
    return isValidArtifactDigest(v) ? 'valid' : 'invalid';
  }, [artifactDigest]);

  const validateFields = (): string | null => {
    const cleanSha = commitSha.trim();
    const cleanDigest = artifactDigest.trim();
    if (!isValidCommitSha(cleanSha)) {
      return 'Enter a valid 40-character hexadecimal Git commit SHA.';
    }
    if (requireDigest && !cleanDigest) {
      return 'Enter the OCI container image digest (sha256: followed by 64 hex characters).';
    }
    if (cleanDigest && !isValidArtifactDigest(cleanDigest)) {
      return 'Container image digest must use the format sha256: followed by 64 hexadecimal characters.';
    }
    if (!configSchemaVersion.trim()) {
      return 'Enter the configuration schema version.';
    }
    if (!summary.trim()) {
      return 'Enter a short change summary explaining what is changing.';
    }
    return null;
  };

  const submitRequest = async () => {
    if (!service) return;
    const validationErr = validateFields();
    if (validationErr) {
      setFormError(validationErr);
      setReviewOpen(false);
      return;
    }

    const cleanSha = commitSha.trim().toLowerCase();
    const cleanDigest = artifactDigest.trim().toLowerCase();

    setFormError(null);
    setSubmitting(true);
    try {
      const key = `web-${service.id}-${crypto.randomUUID()}`;
      const res = await apiFetch<{ intent: DeploymentIntent }>('/api/v1/intents', {
        method: 'POST',
        idempotencyKey: key,
        body: {
          serviceId: service.id,
          environment: service.environment,
          repo: service.repo,
          commitSha: cleanSha,
          ...(cleanDigest ? { artifactDigest: cleanDigest } : {}),
          configSchemaVersion: configSchemaVersion.trim(),
          summary: summary.trim(),
        },
      });
      setReviewOpen(false);
      router.push(`/deployments/${res.intent.id}`);
    } catch (err) {
      setReviewOpen(false);
      if (err instanceof ApiError) {
        setFormError(`${err.code}: ${err.message}`);
      } else {
        setFormError(err instanceof Error ? err.message : 'Failed to create deployment request.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitRequest();
  };

  const handleOpenReview = () => {
    const validationErr = validateFields();
    if (validationErr) {
      setFormError(validationErr);
      return;
    }
    setFormError(null);
    setReviewOpen(true);
  };

  return (
    <AppShell
      title={service ? service.name : 'Service'}
      breadcrumbs={[
        { label: 'Services', href: '/services' },
        { label: service ? service.name : params.id },
      ]}
    >
      <Link
        href="/services"
        className="mb-4 inline-flex items-center gap-1 text-[13.5px] text-[var(--ink-2)] transition-colors hover:text-[var(--ink)]"
      >
        <FiChevronLeft className="h-4 w-4" aria-hidden="true" />
        Services
      </Link>

      {loading && (
        <div className="space-y-4" role="status" aria-live="polite">
          <span className="sr-only">Loading service…</span>
          <div className="h-10 w-56 rounded bg-[var(--well)]" />
          <div className="h-4 w-72 rounded bg-[var(--well)]" />
          <div className="h-72 rounded-xl border border-[var(--line)] bg-[var(--sheet)]" />
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet rounded-xl p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">
            Could not load service
          </div>
          <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
          <Link
            href="/services"
            className="mt-4 inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3.5 text-[13px] font-semibold hover:bg-[var(--hover)]"
          >
            Back to Services
          </Link>
        </div>
      )}

      {!loading && service && (
        <div className="space-y-8">
          {/* Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-[30px] font-semibold leading-[1.1] tracking-[-0.035em] text-[var(--ink)] sm:text-[36px]">
                  {service.name}
                </h1>
                <StatusPill status={latestIntent ? latestIntent.status : 'unverified'} />
              </div>
              <p className="mt-2 text-[14px] text-[var(--ink-2)]">
                <span className="mono text-[13px]">{service.repo}</span> ·{' '}
                <span className="capitalize">{service.environment}</span>
              </p>
            </div>
            {latestIntent && (
              <Link
                href={`/deployments/${latestIntent.id}`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-3 text-[12.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--hover)]"
              >
                Latest deployment
                <FiChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>

          {/* Two-column layout matching Signal Workspace V2 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            {/* Left: Deployment request card */}
            <section className="rounded-xl border border-[var(--line)] bg-[var(--sheet)] p-5 sm:p-6" aria-labelledby="intent-form-title">
              <h2 id="intent-form-title" className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
                Deployment request
              </h2>
              <p className="mt-1.5 text-[13.5px] text-[var(--ink-2)]">
                {COPY.request.helper}
              </p>

              {executorMode === 'disabled' && (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2.5 rounded-lg border border-[var(--attn-border)] bg-[var(--attn-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--attn-ink)]"
                >
                  <FiLock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{COPY.hold.requestNote}</span>
                </div>
              )}

              {sessionUnavailable ? (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-3 text-[13px] text-[var(--danger-ink)]"
                >
                  <FiAlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{COPY.auth.sessionUnavailable}</span>
                </div>
              ) : !canCreateRequest ? (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--well)] px-3.5 py-3 text-[13px] text-[var(--ink-2)]"
                >
                  <FiLock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
                  <span>
                    Submitting deployment requests requires a requester or admin role. Your signed-in role (
                    {principal?.launchpadRoles.join(', ') || 'none'}) is read-only here.
                  </span>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="commitSha" className="text-[13px] font-semibold text-[var(--ink)]">
                        Commit SHA
                      </label>
                      {shaState === 'valid' && (
                        <span className="text-[12px] font-medium text-[var(--ready-ink)]">Valid 40-char SHA</span>
                      )}
                      {shaState === 'invalid' && (
                        <span className="text-[12px] font-medium text-[var(--danger-ink)]">Must be 40 hex characters</span>
                      )}
                    </div>
                    <input
                      id="commitSha"
                      value={commitSha}
                      onChange={(e) => setCommitSha(e.target.value)}
                      required
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="40-character commit SHA"
                      className="mono mt-1.5 h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
                    />
                    <p className="mt-1 text-[12px] text-[var(--ink-3)]">{COPY.request.commitHint}</p>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="artifactDigest" className="text-[13px] font-semibold text-[var(--ink)]">
                        Container image digest{requireDigest ? ' *' : ' (optional)'}
                      </label>
                      {digestState === 'valid' && (
                        <span className="text-[12px] font-medium text-[var(--ready-ink)]">Valid OCI digest</span>
                      )}
                      {digestState === 'invalid' && (
                        <span className="text-[12px] font-medium text-[var(--danger-ink)]">Use sha256: + 64 hex</span>
                      )}
                    </div>
                    <input
                      id="artifactDigest"
                      value={artifactDigest}
                      onChange={(e) => setArtifactDigest(e.target.value)}
                      required={requireDigest}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="sha256:…"
                      className="mono mt-1.5 h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
                    />
                    <p className="mt-1 text-[12px] text-[var(--ink-3)]">{COPY.request.digestHint}</p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="schemaVer" className="block text-[13px] font-semibold text-[var(--ink)]">
                        Config schema version
                      </label>
                      <input
                        id="schemaVer"
                        value={configSchemaVersion}
                        onChange={(e) => setConfigSchemaVersion(e.target.value)}
                        required
                        placeholder="1.0"
                        className="mono mt-1.5 h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] text-[var(--ink)] focus:bg-[var(--sheet)]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="summary" className="block text-[13px] font-semibold text-[var(--ink)]">
                        Change summary
                      </label>
                      <input
                        id="summary"
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        required
                        placeholder="What is changing, and why?"
                        className="mt-1.5 h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
                      />
                    </div>
                  </div>

                  {formError && (
                    <div
                      role="alert"
                      className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
                    >
                      {formError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="lp-btn-primary inline-flex min-h-11 items-center rounded-md px-5 text-[13.5px] font-semibold transition-all disabled:opacity-50"
                    >
                      {submitting ? 'Submitting request…' : 'Request deployment'}
                    </button>
                    <button
                      ref={reviewBtnRef}
                      type="button"
                      disabled={submitting}
                      onClick={handleOpenReview}
                      className="inline-flex min-h-11 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-4 text-[13.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--hover)] disabled:opacity-50"
                    >
                      Review request
                    </button>
                  </div>
                </form>
              )}
            </section>

            {/* Right: Service information card */}
            <aside className="self-start rounded-xl border border-[var(--line)] bg-[var(--sheet)] p-5 sm:p-6" aria-label="Service information">
              <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                Service information
              </h2>
              <dl className="mt-4">
                <Fact name="Owner team" value={service.ownerTeam} />
                <Fact name="Backup owner" value={service.backupOwnerTeam} />
                <Fact
                  name="Environment"
                  value={service.environment.charAt(0).toUpperCase() + service.environment.slice(1)}
                />
                <Fact name="Hostname" value={service.fqdnPolicy} mono />
                <Fact name="Readiness endpoint" value={service.readinessPath} mono />
                <Fact
                  name="Configuration keys (names only)"
                  value={service.requiredConfigKeys.join(', ') || 'None'}
                  mono
                />
                <Fact
                  name="Auto-deploy"
                  value={service.autoDeployDisabled ? 'Disabled' : 'Enabled (blocked)'}
                />
              </dl>

              {executorMode === 'disabled' && (
                <p className="mt-4 flex items-center gap-2 text-[13px] font-medium text-[var(--attn-ink)]">
                  <FiLock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{COPY.hold.shortLabel}</span>
                </p>
              )}

              <details className="lp-disclosure mt-4 border-t border-[var(--line)] pt-3">
                <summary className="flex cursor-pointer items-center justify-between py-1 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]">
                  <span>Additional metadata</span>
                  <FiChevronRight
                    className="lp-disclosure-chevron h-4 w-4 shrink-0 text-[var(--ink-3)]"
                    aria-hidden="true"
                  />
                </summary>
                <dl className="mt-3 text-[12.5px]">
                  <Fact name="System" value={service.system} mono />
                  <Fact name="Type" value={service.type} />
                  <Fact name="Lifecycle" value={service.lifecycle} />
                  <Fact
                    name="Catalog source"
                    value={service.dataSource === 'synthetic_fixture' ? 'Sample fixture' : service.dataSource === 'database' ? 'Catalog database' : 'Live probe'}
                  />
                  {executorMode === 'dokploy' && (
                    <Fact
                      name="Dokploy target"
                      value={targetMapped ? 'Mapped' : 'Unmapped (dispatch blocked)'}
                    />
                  )}
                </dl>
              </details>
            </aside>
          </div>

          {/* Recent Deployments for this Service */}
          <section aria-labelledby="service-recent-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2
                id="service-recent-heading"
                className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
              >
                Recent deployments
              </h2>
              {recentIntents.length > 0 && (
                <Link
                  href="/deployments"
                  className="text-[12.5px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] hover:underline"
                >
                  View all
                </Link>
              )}
            </div>
            {recentIntents.length === 0 ? (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--sheet)] px-5 py-6 text-[13.5px] text-[var(--ink-3)]">
                No deployment requests recorded for this service yet.
              </div>
            ) : (
              <ul className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--sheet)]">
                {recentIntents.slice(0, 5).map((item) => (
                  <li key={item.id} className="border-b border-[var(--line)] last:border-b-0">
                    <Link
                      href={`/deployments/${item.id}`}
                      className="lp-table-row flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold text-[var(--ink)]">
                          {item.summary}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                          <span className="mono">rev {item.commitSha.slice(0, 7)}</span> ·{' '}
                          {item.requestedByEmail} ·{' '}
                          <span className="tabular-nums" title={item.createdAt}>
                            {formatShortTimestamp(item.createdAt)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <StatusPill status={item.status} />
                        <FiChevronRight className="h-4 w-4 text-[var(--ink-3)]" aria-hidden="true" />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Accessible Review Request Confirmation Dialog (portal outside inert shell) */}
      {reviewOpen &&
        service &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-dialog-title"
            aria-describedby="review-dialog-desc"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div
              className="fixed inset-0 bg-[#0B1320]/60"
              onClick={closeReviewModal}
            />
            <div
              ref={dialogRef}
              className="lp-popover lp-animate-in relative z-10 max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-xl p-6"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="review-dialog-title" className="text-[18px] font-semibold text-[var(--ink)]">
                    Review deployment request
                  </h2>
                  <p id="review-dialog-desc" className="mt-1 text-[13px] text-[var(--ink-2)]">
                    {COPY.request.reviewDescription}
                  </p>
                </div>
                <button
                  ref={closeDialogRef}
                  type="button"
                  aria-label="Close review dialog"
                  onClick={closeReviewModal}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                >
                  <FiX className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <dl className="mt-5">
                <Fact name="Service" value={service.name} />
                <Fact
                  name="Environment"
                  value={service.environment.charAt(0).toUpperCase() + service.environment.slice(1)}
                />
                <Fact name="Commit SHA (full)" value={commitSha.trim().toLowerCase()} mono />
                <Fact
                  name="Container image digest (full)"
                  value={artifactDigest.trim().toLowerCase() || 'Not provided'}
                  mono
                />
                <Fact name="Configuration schema version" value={configSchemaVersion.trim()} mono />
                <Fact name="Change summary" value={summary.trim()} />
              </dl>

              <div className="mt-6 flex flex-wrap justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeReviewModal}
                  className="inline-flex min-h-10 items-center rounded-md border border-[var(--line-strong)] bg-[var(--sheet)] px-4 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--hover)]"
                >
                  Edit details
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitRequest()}
                  className="lp-btn-primary inline-flex min-h-10 items-center rounded-md px-4 text-[13px] font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Submitting…' : 'Submit deployment request'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </AppShell>
  );
}
