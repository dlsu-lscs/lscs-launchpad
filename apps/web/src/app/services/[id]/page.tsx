'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { FiChevronLeft } from 'react-icons/fi';
import { AppShell } from '@/components/AppShell';
import { apiFetch, ApiError, getSession } from '@/lib/api';
import type { DeploymentIntent, ServiceItem } from '@/lib/api';

export default function ServiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [service, setService] = useState<ServiceItem | null>(null);
  const [targetMapped, setTargetMapped] = useState<boolean>(true);
  const [executorMode, setExecutorMode] = useState<'fixture' | 'dokploy' | 'disabled'>('fixture');
  const [requireDigest, setRequireDigest] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [commitSha, setCommitSha] = useState('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2');
  const [artifactDigest, setArtifactDigest] = useState('');
  const [configSchemaVersion, setConfigSchemaVersion] = useState('1.0');
  const [summary, setSummary] = useState('Deploy synthetic reference revision');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, sess] = await Promise.all([
        apiFetch<{ service: ServiceItem; targetMapped?: boolean }>(
          `/api/v1/services/${encodeURIComponent(params.id)}`
        ),
        getSession().catch(() => null),
      ]);
      setService(data.service);
      setTargetMapped(data.targetMapped ?? true);
      if (sess?.executorMode) setExecutorMode(sess.executorMode);
      if (typeof sess?.requireArtifactDigest === 'boolean') setRequireDigest(sess.requireArtifactDigest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Service not found.');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!service) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const key = `web-${service.id}-${crypto.randomUUID()}`;
      const cleanDigest = artifactDigest.trim().toLowerCase();
      const res = await apiFetch<{ intent: DeploymentIntent }>('/api/v1/intents', {
        method: 'POST',
        idempotencyKey: key,
        body: {
          serviceId: service.id,
          environment: service.environment,
          repo: service.repo,
          commitSha: commitSha.trim().toLowerCase(),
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
    <AppShell title={service ? service.name : 'Service'}>
      <Link
        href="/services"
        className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
      >
        <FiChevronLeft className="h-4 w-4" aria-hidden="true" />
        Services
      </Link>

      {loading && <div className="lp-sheet p-6 text-[13.5px] text-[var(--ink-2)]" role="status">Loading service…</div>}

      {!loading && error && (
        <div className="lp-sheet p-6" role="alert">
          <div className="text-[14px] font-semibold text-[var(--danger-ink)]">Could not load service</div>
          <p className="mt-1 text-[13px] text-[var(--ink-2)]">{error}</p>
        </div>
      )}

      {!loading && service && (
        <div className="space-y-6">
          <div>
            <h1 className="text-[24px] font-bold tracking-tight text-[var(--ink)]">{service.name}</h1>
            <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">
              {service.ownerTeam} · <span className="capitalize">{service.environment}</span> ·{' '}
              <span className="mono">{service.repo}</span>
            </p>
          </div>

          <div className="lp-sheet grid grid-cols-1 divide-y divide-[var(--line)] md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">FQDN policy</div>
              <div className="mono mt-1 text-[13.5px] font-medium text-[var(--ink)]">{service.fqdnPolicy}</div>
              <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">Readiness: {service.readinessPath}</div>
            </div>
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">Required config keys</div>
              <div className="mono mt-1 text-[13px] font-medium text-[var(--ink)]">
                {service.requiredConfigKeys.join(', ') || 'None'}
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">Names only — values never stored</div>
            </div>
            <div className="p-4">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">Data provenance</div>
              <div className="mt-1 text-[13.5px] font-semibold text-[var(--ink)]">
                {service.dataSource === 'synthetic_fixture' ? 'Synthetic fixture' : service.dataSource}
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                Auto-deploy: {service.autoDeployDisabled ? 'Disabled (single-writer)' : 'Enabled (blocked)'}
              </div>
              {executorMode === 'dokploy' && (
                <div
                  className={`mt-1 text-[12px] font-medium ${
                    targetMapped ? 'text-[var(--ink-2)]' : 'text-[var(--danger-ink)]'
                  }`}
                >
                  Dokploy target: {targetMapped ? 'Mapped' : 'Unmapped (dispatch blocked)'}
                </div>
              )}
              {executorMode === 'disabled' && (
                <div className="mt-1 text-[12px] font-medium text-[var(--attn-ink)]">
                  Automated dispatch: Held (Dokploy security hold)
                </div>
              )}
            </div>
          </div>

          <section className="lp-sheet p-5" aria-labelledby="intent-form-title">
            <h2 id="intent-form-title" className="text-[16px] font-semibold text-[var(--ink)]">
              Create deployment intent
            </h2>
            <p className="mt-1 text-[13px] text-[var(--ink-2)]">
              Records an immutable, SHA-256 hashed deployment intent in PostgreSQL. Requester authorization and single-writer locks are enforced server-side.
            </p>
            <form onSubmit={handleSubmit} className="mt-4 max-w-xl space-y-3.5">
              <div>
                <label htmlFor="commitSha" className="block text-[12.5px] font-semibold text-[var(--ink)]">
                  Commit SHA (40 hex)
                </label>
                <input
                  id="commitSha"
                  value={commitSha}
                  onChange={(e) => setCommitSha(e.target.value)}
                  required
                  className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] focus:bg-[var(--sheet)]"
                />
              </div>
              <div>
                <label htmlFor="artifactDigest" className="block text-[12.5px] font-semibold text-[var(--ink)]">
                  Artifact digest (OCI sha256:…){requireDigest ? ' *' : ' (optional)'}
                </label>
                <input
                  id="artifactDigest"
                  value={artifactDigest}
                  onChange={(e) => setArtifactDigest(e.target.value)}
                  required={requireDigest}
                  placeholder="sha256:0123…"
                  className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] focus:bg-[var(--sheet)]"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="schemaVer" className="block text-[12.5px] font-semibold text-[var(--ink)]">
                    Config schema
                  </label>
                  <input
                    id="schemaVer"
                    value={configSchemaVersion}
                    onChange={(e) => setConfigSchemaVersion(e.target.value)}
                    required
                    className="mono mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13px] focus:bg-[var(--sheet)]"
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
                    className="mt-1 h-10 w-full rounded-md border border-[var(--line-strong)] bg-[var(--well)] px-3 text-[13.5px] focus:bg-[var(--sheet)]"
                  />
                </div>
              </div>

              {formError && (
                <div role="alert" className="rounded-md border border-[var(--danger-ink)]/30 bg-[var(--danger-bg)] px-3 py-2.5 text-[13px] text-[var(--danger-ink)]">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="lp-btn-primary inline-flex min-h-10 items-center rounded-md px-4 text-[13.5px] font-semibold disabled:opacity-50"
              >
                {submitting ? 'Creating intent…' : 'Create deployment intent'}
              </button>
            </form>
          </section>
        </div>
      )}
    </AppShell>
  );
}
