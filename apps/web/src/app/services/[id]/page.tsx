'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { FiChevronRight, FiPauseCircle } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { StatusPill } from '@/components/StatusPill';
import { apiFetch, ApiError, getSession } from '@/lib/api';
import { formatShortTimestamp, isValidArtifactDigest, isValidCommitSha } from '@/lib/format';
import type { DeploymentIntent, ServiceItem } from '@/lib/api';

export default function ServiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [service, setService] = useState<ServiceItem | null>(null);
  const [recentIntents, setRecentIntents] = useState<DeploymentIntent[]>([]);
  const [targetMapped, setTargetMapped] = useState<boolean>(true);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled'>('fixture');
  const [requireDigest, setRequireDigest] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [commitSha, setCommitSha] = useState('');
  const [artifactDigest, setArtifactDigest] = useState('');
  const [configSchemaVersion, setConfigSchemaVersion] = useState('1.0');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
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
      if (sess?.executorMode) setExecutorMode(sess.executorMode);
      if (typeof sess?.requireArtifactDigest === 'boolean') setRequireDigest(sess.requireArtifactDigest);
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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!service) return;
    setFormError(null);
    const cleanSha = commitSha.trim().toLowerCase();
    const cleanDigest = artifactDigest.trim().toLowerCase();

    if (!isValidCommitSha(cleanSha)) {
      setFormError('Enter a valid 40-character hexadecimal Git commit SHA.');
      return;
    }
    if (cleanDigest && !isValidArtifactDigest(cleanDigest)) {
      setFormError('Artifact digest must use the format sha256:<64 hex characters>.');
      return;
    }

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
      router.push(`/deployments/${res.intent.id}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(`${err.code}: ${err.message}`);
      } else {
        setFormError(err instanceof Error ? err.message : 'Failed to create deployment intent.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      title={service ? service.name : 'Service'}
      breadcrumbs={[
        { label: 'Services', href: '/services' },
        { label: service ? service.name : params.id },
      ]}
    >
      {loading && (
        <div className="space-y-4" role="status" aria-live="polite">
          <span className="sr-only">Loading service…</span>
          <div className="h-8 w-48 rounded bg-[var(--well)]" />
          <div className="h-4 w-72 rounded bg-[var(--well)]" />
          <div className="h-64 rounded-lg border border-[var(--line)] bg-[var(--sheet)]" />
        </div>
      )}

      {!loading && error && (
        <div className="lp-sheet p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load service</div>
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
        <div className="space-y-7">
          {/* Identity header */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em] text-[var(--ink)]">
                  {service.name}
                </h1>
                <StatusPill status={latestIntent ? latestIntent.status : 'unverified'} />
              </div>
              <p className="mt-1.5 text-[13px] text-[var(--ink-2)]">
                {service.ownerTeam} · <span className="capitalize">{service.environment}</span> ·{' '}
                <span className="mono">{service.repo}</span>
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

          {/* Two-column operational layout */}
          <div className="grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_340px]">
            {/* Left: Deployment Intent Form */}
            <section className="lp-sheet p-5 sm:p-6" aria-labelledby="intent-form-title">
              <h2 id="intent-form-title" className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                Request deployment
              </h2>
              <p className="mt-1 text-[13px] text-[var(--ink-2)]">
                Create an immutable deployment intent locked to a specific commit revision for independent review.
              </p>

              {executorMode === 'disabled' && (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2.5 rounded-md border border-[var(--attn-border)] bg-[var(--attn-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--attn-ink)]"
                >
                  <FiPauseCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Automated dispatch is currently held. You can still submit intents, run preflight checks, and complete independent reviews.
                  </span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="commitSha" className="text-[12.5px] font-semibold text-[var(--ink)]">
                      Commit SHA
                    </label>
                    <span
                      className={`text-[11.5px] ${
                        shaState === 'valid'
                          ? 'text-[var(--ready-ink)]'
                          : shaState === 'invalid'
                            ? 'text-[var(--danger-ink)]'
                            : 'text-[var(--ink-3)]'
                      }`}
                    >
                      {shaState === 'valid'
                        ? 'Valid 40-char SHA'
                        : shaState === 'invalid'
                          ? 'Must be 40 hex characters'
                          : '40 hex characters'}
                    </span>
                  </div>
                  <input
                    id="commitSha"
                    value={commitSha}
                    onChange={(e) => setCommitSha(e.target.value)}
                    required
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="e.g. a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2"
                    className="mono mt-1.5 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="artifactDigest" className="text-[12.5px] font-semibold text-[var(--ink)]">
                      Artifact digest{requireDigest ? ' *' : ''}
                    </label>
                    <span
                      className={`text-[11.5px] ${
                        digestState === 'valid'
                          ? 'text-[var(--ready-ink)]'
                          : digestState === 'invalid'
                            ? 'text-[var(--danger-ink)]'
                            : 'text-[var(--ink-3)]'
                      }`}
                    >
                      {digestState === 'valid'
                        ? 'Valid OCI digest'
                        : digestState === 'invalid'
                          ? 'Use sha256: + 64 hex'
                          : requireDigest
                            ? 'Required · sha256:…'
                            : 'Optional · sha256:…'}
                    </span>
                  </div>
                  <input
                    id="artifactDigest"
                    value={artifactDigest}
                    onChange={(e) => setArtifactDigest(e.target.value)}
                    required={requireDigest}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="sha256:0123456789abcdef…"
                    className="mono mt-1.5 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div>
                    <label htmlFor="schemaVer" className="block text-[12.5px] font-semibold text-[var(--ink)]">
                      Config schema
                    </label>
                    <input
                      id="schemaVer"
                      value={configSchemaVersion}
                      onChange={(e) => setConfigSchemaVersion(e.target.value)}
                      required
                      placeholder="1.0"
                      className="mono mt-1.5 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] text-[var(--ink)] focus:bg-[var(--sheet)]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="summary" className="block text-[12.5px] font-semibold text-[var(--ink)]">
                      Change summary
                    </label>
                    <input
                      id="summary"
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      required
                      placeholder="Brief description of what is changing"
                      className="mt-1.5 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--sheet)]"
                    />
                  </div>
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2.5 text-[13px] text-[var(--danger-ink)]"
                  >
                    {formError}
                  </div>
                )}

                <div className="pt-1">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="lp-btn-primary inline-flex min-h-10 items-center rounded-md px-4 text-[13.5px] font-semibold transition-all disabled:opacity-50"
                  >
                    {submitting ? 'Creating intent…' : 'Create deployment intent'}
                  </button>
                </div>
              </form>
            </section>

            {/* Right: Service Specification Rail */}
            <aside className="space-y-5" aria-label="Service specification">
              <div>
                <h2 className="border-b border-[var(--ink)] pb-2 text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-3)]">
                  Ownership &amp; Identity
                </h2>
                <dl className="divide-y divide-[var(--line)] text-[13px]">
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-[var(--ink-3)]">Owner team</dt>
                    <dd className="text-right font-medium text-[var(--ink)]">{service.ownerTeam}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-[var(--ink-3)]">Backup owner</dt>
                    <dd className="text-right text-[var(--ink-2)]">{service.backupOwnerTeam}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-[var(--ink-3)]">System</dt>
                    <dd className="mono text-right text-[12.5px] text-[var(--ink)]">{service.system}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-[var(--ink-3)]">Type</dt>
                    <dd className="text-right capitalize text-[var(--ink-2)]">{service.type}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-[var(--ink-3)]">Lifecycle</dt>
                    <dd className="text-right capitalize text-[var(--ink-2)]">{service.lifecycle}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-[var(--ink-3)]">Environment</dt>
                    <dd className="text-right capitalize text-[var(--ink-2)]">{service.environment}</dd>
                  </div>
                </dl>
              </div>

              {/* Progressive disclosure for technical configuration & policies */}
              <details className="lp-disclosure rounded-md border border-[var(--line)] bg-[var(--sheet)]" open>
                <summary className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--hover)]">
                  <span>Technical specification &amp; policies</span>
                  <FiChevronRight
                    className="lp-disclosure-chevron h-4 w-4 shrink-0 text-[var(--ink-3)]"
                    aria-hidden="true"
                  />
                </summary>
                <div className="space-y-3 border-t border-[var(--line)] px-3.5 py-3 text-[12.5px]">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                      FQDN policy
                    </div>
                    <div className="mono mt-0.5 break-all text-[var(--ink)]">{service.fqdnPolicy}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                      Readiness endpoint
                    </div>
                    <div className="mono mt-0.5 text-[var(--ink)]">{service.readinessPath}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                      Required config keys (names only)
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {service.requiredConfigKeys.length > 0 ? (
                        service.requiredConfigKeys.map((key) => (
                          <span
                            key={key}
                            className="mono rounded border border-[var(--line)] bg-[var(--well)] px-2 py-0.5 text-[11.5px] text-[var(--ink)]"
                          >
                            {key}
                          </span>
                        ))
                      ) : (
                        <span className="text-[var(--ink-3)]">None required</span>
                      )}
                    </div>
                  </div>
                  <div className="border-t border-[var(--line)] pt-2.5 text-[12px] text-[var(--ink-2)]">
                    <div>
                      Auto-deploy: <strong className="font-medium text-[var(--ink)]">{service.autoDeployDisabled ? 'Disabled (single-writer)' : 'Enabled (blocked)'}</strong>
                    </div>
                    <div className="mt-1">
                      Catalog source: <span className="mono">{service.dataSource === 'synthetic_fixture' ? 'synthetic_fixture' : service.dataSource}</span>
                    </div>
                    {executorMode === 'dokploy' && (
                      <div
                        className={`mt-1 font-medium ${
                          targetMapped ? 'text-[var(--ink-2)]' : 'text-[var(--danger-ink)]'
                        }`}
                      >
                        Target mapping: {targetMapped ? 'Mapped' : 'Unmapped (dispatch blocked)'}
                      </div>
                    )}
                  </div>
                </div>
              </details>
            </aside>
          </div>

          {/* Recent Deployments for this Service */}
          <section aria-labelledby="service-recent-heading">
            <div className="flex items-center justify-between border-b border-[var(--ink)] pb-2">
              <h2
                id="service-recent-heading"
                className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-3)]"
              >
                Recent deployments
              </h2>
              {recentIntents.length > 0 && (
                <Link
                  href="/deployments"
                  className="text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] hover:underline"
                >
                  View all deployments
                </Link>
              )}
            </div>
            {recentIntents.length === 0 ? (
              <p className="border-b border-[var(--line)] py-6 text-[13px] text-[var(--ink-3)]">
                No deployment intents recorded for this service yet.
              </p>
            ) : (
              <ul>
                {recentIntents.slice(0, 5).map((item) => (
                  <li key={item.id} className="border-b border-[var(--line)]">
                    <Link
                      href={`/deployments/${item.id}`}
                      className="lp-table-row flex flex-wrap items-center justify-between gap-3 px-2 py-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-semibold text-[var(--ink)]">
                          {item.summary}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                          <span className="mono">rev {item.commitSha.slice(0, 7)}</span> · {item.requestedByEmail} ·{' '}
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
    </AppShell>
  );
}
