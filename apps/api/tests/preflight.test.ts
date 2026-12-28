import { describe, expect, it } from 'vitest';
import type { DeploymentIntent, ServiceDescriptor } from '@lscs-launchpad/shared';
import { runPreflight } from '../src/deploy/preflight.ts';

const baseService: ServiceDescriptor = {
  id: 'reference-api',
  name: 'Reference API',
  system: 'launchpad-pilot',
  type: 'service',
  lifecycle: 'experimental',
  ownerTeam: 'reference-team',
  backupOwnerTeam: 'sysfra',
  repo: 'dlsu-lscs/reference-api',
  environment: 'development',
  fqdnPolicy: 'reference-api.dev.dlsu-lscs.org',
  readinessPath: '/readyz',
  requiredConfigKeys: ['APP_ENV', 'PORT'],
  autoDeployDisabled: true,
  dataSource: 'synthetic_fixture',
};

const baseIntent: DeploymentIntent = {
  id: '33333333-3333-4333-8333-333333333301',
  serviceId: 'reference-api',
  environment: 'development',
  repo: 'dlsu-lscs/reference-api',
  commitSha: 'a'.repeat(40),
  artifactDigest: null,
  configSchemaVersion: '1.0',
  summary: 'Preflight check test',
  intentSha256: 'b'.repeat(64),
  idempotencyKey: 'preflight-key-1',
  status: 'approved',
  requestedById: '11111111-1111-4111-8111-111111111101',
  requestedByEmail: 'alice.requester@dlsu.edu.ph',
  approvedById: '11111111-1111-4111-8111-111111111102',
  approvedByEmail: 'bob.reviewer@dlsu.edu.ph',
  approvedAt: new Date().toISOString(),
  preflightPassedAt: null,
  preflightReport: null,
  dataSource: 'synthetic_fixture',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe('runPreflight (fail-closed)', () => {
  it('passes when all required key names, single-writer, target, and route policy match', () => {
    const report = runPreflight(baseService, baseIntent, {
      presentConfigKeys: ['APP_ENV', 'PORT', 'EXTRA_KEY'],
      activeRoutes: { 'sandbox-web.dev.dlsu-lscs.org': 'sandbox-web' },
    });
    expect(report.ok).toBe(true);
    expect(report.missingKeys).toEqual([]);
    expect(report.routeCollisionOwner).toBeNull();
  });

  it('blocks on missing required config keys', () => {
    const report = runPreflight(baseService, baseIntent, { presentConfigKeys: ['APP_ENV'] });
    expect(report.ok).toBe(false);
    expect(report.missingKeys).toEqual(['PORT']);
  });

  it('blocks on competing autoDeploy enabled', () => {
    const report = runPreflight(
      { ...baseService, autoDeployDisabled: false },
      baseIntent,
      { presentConfigKeys: ['APP_ENV', 'PORT'] }
    );
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.check === 'single_writer_auto_deploy')?.ok).toBe(false);
  });

  it('blocks on route policy mismatch and route collision', () => {
    const mismatch = runPreflight(baseService, baseIntent, {
      presentConfigKeys: ['APP_ENV', 'PORT'],
      requestedFqdn: 'wrong.dev.dlsu-lscs.org',
    });
    expect(mismatch.ok).toBe(false);

    const collision = runPreflight(baseService, baseIntent, {
      presentConfigKeys: ['APP_ENV', 'PORT'],
      activeRoutes: { 'reference-api.dev.dlsu-lscs.org': 'other-app' },
    });
    expect(collision.ok).toBe(false);
    expect(collision.routeCollisionOwner).toBe('other-app');
  });
});
