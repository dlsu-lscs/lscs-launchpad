import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { createLogger } from '../src/logger.ts';
import { InMemoryLaunchpadRepository } from '../src/db/repository.ts';
import { FixtureIdentityProvider } from '../src/identity/fixture-provider.ts';
import { IdentityUnavailableError } from '../src/identity/port.ts';
import type { IdentityPort } from '../src/identity/port.ts';
import { DisabledDeploymentExecutor } from '../src/deploy/executor.ts';
import type { DeploymentExecutorPort, DispatchRequest } from '../src/deploy/executor.ts';
import { createApp } from '../src/app.ts';

const ORIGIN = 'http://127.0.0.1:3000';
const VALID_COMMIT = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const VALID_DIGEST = 'sha256:' + '0'.repeat(64);

function makeTestApp(overrides: {
  identity?: IdentityPort;
  dbReady?: () => Promise<boolean>;
  rateLimitMax?: number;
  logLines?: string[];
  identityProviderMode?: 'fixture' | 'core-v3';
} = {}) {
  const lines = overrides.logLines ?? [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString('utf8'));
      cb();
    },
  });
  const config = loadConfig({
    NODE_ENV: 'test',
    ALLOWED_ORIGIN: ORIGIN,
    IDENTITY_PROVIDER: overrides.identityProviderMode ?? 'fixture',
    CORE_API_URL: overrides.identityProviderMode === 'core-v3' ? 'http://127.0.0.1:8080' : undefined,
    CORE_API_KEY: overrides.identityProviderMode === 'core-v3' ? 'lscs_synthetic_test_key_0001' : undefined,
    RATE_LIMIT_MAX: String(overrides.rateLimitMax ?? 100),
    LOG_LEVEL: 'info',
  });
  const repository = new InMemoryLaunchpadRepository();
  const identity = overrides.identity ?? new FixtureIdentityProvider();
  const logger = createLogger({ level: 'info', destination: sink });
  const app = createApp({
    config,
    logger,
    identity,
    repository,
    checkDbReady: overrides.dbReady ?? (async () => true),
  });
  return { app, repository, lines };
}

describe('Launchpad API foundation', () => {
  it('exposes /health/live, /health/ready, and security headers', async () => {
    const { app } = makeTestApp();
    const live = await request(app).get('/api/v1/health/live');
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'live' });
    expect(live.headers['x-frame-options']).toBe('DENY');
    expect(live.headers['x-content-type-options']).toBe('nosniff');
    expect(live.headers['referrer-policy']).toBe('same-origin');
    expect(live.headers['cache-control']).toBe('no-store');
    expect(live.headers['x-request-id']).toBeTruthy();

    const ready = await request(app).get('/api/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');
  });

  it('fails closed on /health/ready when DB or identity check fails', async () => {
    const downDb = makeTestApp({ dbReady: async () => false });
    const r1 = await request(downDb.app).get('/api/v1/health/ready');
    expect(r1.status).toBe(503);
    expect(r1.body.checks.database.ok).toBe(false);

    const badId: IdentityPort = {
      mode: 'fixture',
      lookupByEmail: async () => null,
      checkHealth: async () => ({ ok: false, provider: 'fixture', reason: 'down' }),
    };
    const downId = makeTestApp({ identity: badId });
    const r2 = await request(downId.app).get('/api/v1/health/ready');
    expect(r2.status).toBe(503);
    expect(r2.body.checks.identity.ok).toBe(false);
  });

  it('enforces default-deny authz (unauthenticated, revoked, Core-member-only, cross-team, test header disabled in core-v3)', async () => {
    const { app } = makeTestApp();
    const unauth = await request(app).get('/api/v1/services');
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe('UNAUTHENTICATED');

    const revoked = await request(app)
      .get('/api/v1/services')
      .set('x-launchpad-test-email', 'revoked.officer@dlsu.edu.ph');
    expect(revoked.status).toBe(403);

    // Core membership alone MUST NOT authorize Launchpad access.
    const memberOnly = await request(app)
      .get('/api/v1/services')
      .set('x-launchpad-test-email', 'member.only@dlsu.edu.ph');
    expect(memberOnly.status).toBe(403);
    expect(memberOnly.body.code).toBe('FORBIDDEN');

    // Cross-team requester denied for reference-team service.
    const crossTeam = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'req-key-cross-team')
      .set('x-launchpad-test-email', 'carol.other@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        configSchemaVersion: '1.0',
        summary: 'Attempt cross-team deploy',
      });
    expect(crossTeam.status).toBe(403);

    // Fixture header is ignored when identity mode is core-v3 (even if an adapter is misconfigured).
    const coreMode = makeTestApp({ identityProviderMode: 'core-v3' });
    const bypassed = await request(coreMode.app)
      .get('/api/v1/services')
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph');
    expect(bypassed.status).toBe(401);
  });

  it('enforces strict Origin CSRF protection on unsafe methods', async () => {
    const { app } = makeTestApp();
    const missingOrigin = await request(app)
      .post('/api/v1/intents')
      .set('Idempotency-Key', 'req-key-no-origin')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({});
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.body.code).toBe('CSRF_ORIGIN_DENIED');

    const badOrigin = await request(app)
      .post('/api/v1/intents')
      .set('Origin', 'https://evil.example')
      .set('Idempotency-Key', 'req-key-bad-origin')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({});
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.code).toBe('CSRF_ORIGIN_DENIED');
  });

  it('enforces idempotency, single-writer conflict, no self-approval, exact-intent hash, and audit trail', async () => {
    const { app, repository } = makeTestApp();
    const payload = {
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: VALID_COMMIT,
      artifactDigest: VALID_DIGEST,
      configSchemaVersion: '1.0',
      summary: 'Deploy synthetic reference revision',
    };

    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'intent-key-0001')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.replayed).toBe(false);
    const { id, intentSha256 } = created.body.intent;

    // Exact retry replays original intent without creating a duplicate.
    const replay = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'intent-key-0001')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.intent.id).toBe(id);

    // Reusing key with different payload fails with 409.
    const keyReuse = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'intent-key-0001')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ ...payload, commitSha: 'b'.repeat(40) });
    expect(keyReuse.status).toBe(409);
    expect(keyReuse.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // Different key targeting same active slot fails with 409 single-writer conflict.
    const conflict = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'intent-key-0002')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ ...payload, commitSha: 'c'.repeat(40) });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('SINGLE_WRITER_CONFLICT');

    // Self-approval denied (even if reviewer role were somehow granted).
    const selfApprove = await request(app)
      .post(`/api/v1/intents/${id}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ expectedIntentSha256: intentSha256, rationale: 'Self approve attempt' });
    expect(selfApprove.status).toBe(403);

    // Tampered / stale intent hash denied with 409.
    const badHash = await request(app)
      .post(`/api/v1/intents/${id}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: 'f'.repeat(64), rationale: 'Wrong hash check' });
    expect(badHash.status).toBe(409);
    expect(badHash.body.code).toBe('INTENT_HASH_MISMATCH');

    // Independent qualified reviewer with exact hash succeeds.
    const approved = await request(app)
      .post(`/api/v1/intents/${id}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: intentSha256, rationale: 'Verified commit SHA and nonprod scope.' });
    expect(approved.status).toBe(200);
    expect(approved.body.intent.status).toBe('approved');
    expect(approved.body.intent.approvedByEmail).toBe('bob.reviewer@dlsu.edu.ph');

    // Duplicate approval rejected.
    const dupApprove = await request(app)
      .post(`/api/v1/intents/${id}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: intentSha256, rationale: 'Duplicate approval' });
    expect(dupApprove.status).toBe(409);
    expect(dupApprove.body.code).toBe('INVALID_STATE_TRANSITION');

    // Audit trail captures both transitions.
    const events = await repository.listAuditEvents(id);
    expect(events.map((e) => e.eventType)).toEqual(['intent.approved', 'intent.created']);
  });

  it('fails closed with 503 when identity provider is unavailable during request', async () => {
    const downIdentity: IdentityPort = {
      mode: 'fixture',
      lookupByEmail: async () => {
        throw new IdentityUnavailableError('Simulated Core outage');
      },
      checkHealth: async () => ({ ok: false, provider: 'fixture' }),
    };
    const { app } = makeTestApp({ identity: downIdentity });
    const res = await request(app)
      .get('/api/v1/me')
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('IDENTITY_UNAVAILABLE');
  });

  it('rate limits excessive requests with RFC-7807 Problem JSON', async () => {
    const { app } = makeTestApp({ rateLimitMax: 2 });
    const r1 = await request(app).get('/api/v1/me').set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph');
    const r2 = await request(app).get('/api/v1/me').set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph');
    const r3 = await request(app).get('/api/v1/me').set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph');
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.code).toBe('RATE_LIMITED');
  });

  it('redacts sensitive headers and credentials from structured JSON logs', async () => {
    const lines: string[] = [];
    const { app } = makeTestApp({ logLines: lines });
    await request(app)
      .get('/api/v1/me')
      .set('Authorization', 'Bearer lscs_SUPER_SECRET_KEY')
      .set('Cookie', 'lscs-launchpad.session=SECRET_COOKIE')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph');

    const joined = lines.join('');
    expect(joined).not.toContain('SUPER_SECRET_KEY');
    expect(joined).not.toContain('SECRET_COOKIE');
    expect(joined).toContain('[REDACTED]');
  });
});

describe('Live integration wiring & security gates', () => {
  it('enforces team-scoped read authorization on services, intents, and audit events', async () => {
    const { app } = makeTestApp();
    const listSvc = await request(app)
      .get('/api/v1/services')
      .set('x-launchpad-test-email', 'carol.other@dlsu.edu.ph');
    expect(listSvc.status).toBe(200);
    expect(listSvc.body.services).toEqual([]);

    const oneSvc = await request(app)
      .get('/api/v1/services/reference-api')
      .set('x-launchpad-test-email', 'carol.other@dlsu.edu.ph');
    expect(oneSvc.status).toBe(403);

    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'team-scope-key-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Team scoped read test',
      });
    expect(created.status).toBe(201);
    const intentId = created.body.intent.id as string;

    const otherIntent = await request(app)
      .get(`/api/v1/intents/${intentId}`)
      .set('x-launchpad-test-email', 'carol.other@dlsu.edu.ph');
    expect(otherIntent.status).toBe(403);

    const otherAudit = await request(app)
      .get(`/api/v1/audit-events?intentId=${intentId}`)
      .set('x-launchpad-test-email', 'carol.other@dlsu.edu.ph');
    expect(otherAudit.status).toBe(403);
  });

  it('enforces immutable digest, mapped Dokploy target, no simulateOutcome, reconciliation lookup, and blocks readiness override', async () => {
    const dispatches: DispatchRequest[] = [];
    const lookups: Array<{ appId: string; corrId: string }> = [];
    const mockDokploy: DeploymentExecutorPort = {
      mode: 'dokploy',
      async dispatch(req) {
        dispatches.push(req);
        return {
          outcome: 'unknown_reconcile',
          externalDeploymentId: null,
          errorCode: 'DOKPLOY_TRANSPORT_UNKNOWN',
          errorSummary: 'Simulated ambiguous response.',
        };
      },
      async lookupByCorrelation(applicationId, correlationId) {
        lookups.push({ appId: applicationId, corrId: correlationId });
        return { found: true, externalDeploymentId: 'dok-live-999', status: 'done' };
      },
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: ORIGIN,
      IDENTITY_PROVIDER: 'fixture',
      EXECUTOR_MODE: 'dokploy',
      DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org',
      DOKPLOY_API_KEY: 'dk-mock-secret',
      DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"mapped-dok-app-42"}',
      DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
      LOG_LEVEL: 'info',
    });
    const repository = new InMemoryLaunchpadRepository();
    const app = createApp({
      config,
      logger: createLogger({ level: 'silent' }),
      identity: new FixtureIdentityProvider(),
      repository,
      executor: mockDokploy,
      checkDbReady: async () => true,
    });

    // Missing artifactDigest rejected in dokploy mode.
    const noDigest = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'dok-no-digest-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        configSchemaVersion: '1.0',
        summary: 'Missing digest should fail',
      });
    expect(noDigest.status).toBe(422);
    expect(noDigest.body.code).toBe('ARTIFACT_DIGEST_REQUIRED');

    // Unmapped service fails closed on dispatch before touching executor.
    const unmappedCreated = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'dok-unmapped-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'sandbox-web',
        environment: 'development',
        repo: 'dlsu-lscs/sandbox-web',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Unmapped service intent',
      });
    expect(unmappedCreated.status).toBe(201);
    const unmappedId = unmappedCreated.body.intent.id as string;
    await request(app)
      .post(`/api/v1/intents/${unmappedId}/preflight`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ presentConfigKeys: ['PUBLIC_ENV'] });
    await request(app)
      .post(`/api/v1/intents/${unmappedId}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: unmappedCreated.body.intent.intentSha256, rationale: 'Approve unmapped' });
    const unmappedDispatch = await request(app)
      .post(`/api/v1/intents/${unmappedId}/dispatch`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(unmappedDispatch.status).toBe(503);
    expect(unmappedDispatch.body.code).toBe('EXECUTOR_TARGET_UNMAPPED');
    expect(dispatches).toHaveLength(0);

    // Mapped service dispatches with mapped applicationId and strips simulateOutcome.
    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'dok-mapped-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Mapped Dokploy intent',
      });
    const intentId = created.body.intent.id as string;
    await request(app)
      .post(`/api/v1/intents/${intentId}/preflight`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ presentConfigKeys: ['APP_ENV', 'PORT'] });
    await request(app)
      .post(`/api/v1/intents/${intentId}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: created.body.intent.intentSha256, rationale: 'Approved exact digest' });

    const disp = await request(app)
      .post(`/api/v1/intents/${intentId}/dispatch`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ simulateOutcome: 'ok' });
    expect(disp.status).toBe(504);
    expect(dispatches).toHaveLength(1);
    expect(dispatches[0]?.applicationId).toBe('mapped-dok-app-42');
    expect(dispatches[0]?.expectedImageRepo).toBe('ghcr.io/dlsu-lscs/reference-api');
    expect(dispatches[0]?.simulateOutcome).toBeUndefined();

    // Evidence-based reconciliation lookup uses mapped applicationId & audits query.
    const lookupRes = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile/lookup`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(lookupRes.status).toBe(200);
    expect(lookupRes.body.found).toBe(true);
    expect(lookupRes.body.externalDeploymentId).toBe('dok-live-999');
    expect(lookups[0]?.appId).toBe('mapped-dok-app-42');

    // Confirming running without externalDeploymentId is rejected server-side in dokploy mode.
    const missingExt = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_running', note: 'Missing external id check.' });
    expect(missingExt.status).toBe(422);

    // Confirming failed while Dokploy reports non-terminal status ('done') MUST be rejected (no premature unlock).
    const badFail = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_failed', note: 'Attempt premature unlock.' });
    expect(badFail.status).toBe(409);
    expect(badFail.body.code).toBe('RECONCILIATION_REQUIRED');

    // Confirming running with mismatched externalDeploymentId MUST be rejected.
    const badExt = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-wrong-id', note: 'Mismatched id.' });
    expect(badExt.status).toBe(409);
    expect(badExt.body.code).toBe('RECONCILIATION_REQUIRED');

    // Reconcile running -> attempting custom targetUrl override on verify-readiness is denied (403).
    await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-live-999', note: 'Verified via lookup.' });

    const badOverride = await request(app)
      .post(`/api/v1/intents/${intentId}/verify-readiness`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ targetUrl: 'http://169.254.169.254/latest/meta-data/' });
    expect(badOverride.status).toBe(403);
    expect(badOverride.body.code).toBe('READINESS_TARGET_DENIED');
  });

  it('blocks concurrent reconcile, readiness verification, and competing intents during active delayed dispatch', async () => {
    let releaseDispatch!: () => void;
    let enteredDispatch!: () => void;
    const dispatchStarted = new Promise<void>((resolve) => { enteredDispatch = resolve; });
    const dispatchGate = new Promise<void>((resolve) => { releaseDispatch = resolve; });

    const delayedExecutor: DeploymentExecutorPort = {
      mode: 'dokploy',
      async dispatch() {
        enteredDispatch();
        await dispatchGate;
        return {
          outcome: 'unknown_reconcile',
          externalDeploymentId: null,
          errorCode: 'DOKPLOY_TRANSPORT_UNKNOWN',
          errorSummary: 'Delayed ambiguous outcome.',
        };
      },
      async lookupByCorrelation() {
        return { found: true, externalDeploymentId: 'dok-delayed-777', status: 'running' };
      },
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: ORIGIN,
      IDENTITY_PROVIDER: 'fixture',
      EXECUTOR_MODE: 'dokploy',
      DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org',
      DOKPLOY_API_KEY: 'dk-mock-secret',
      DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"mapped-dok-app-42"}',
      DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
      LOG_LEVEL: 'silent',
    });
    const app = createApp({
      config,
      logger: createLogger({ level: 'silent' }),
      identity: new FixtureIdentityProvider(),
      repository: new InMemoryLaunchpadRepository(),
      executor: delayedExecutor,
      readinessProbe: async () => ({
        classification: 'verified_ready',
        targetUrl: 'https://reference-api.dev.dlsu-lscs.org/readyz',
        observedServiceId: 'reference-api',
        observedRevision: VALID_COMMIT,
        observedDigest: VALID_DIGEST,
        httpStatus: 200,
        tlsVerified: true,
        detail: 'Simulated ready',
      }),
      checkDbReady: async () => true,
    });

    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'delayed-race-001')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Delayed dispatch concurrency test',
      });
    const intentId = created.body.intent.id as string;
    await request(app)
      .post(`/api/v1/intents/${intentId}/preflight`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ presentConfigKeys: ['APP_ENV', 'PORT'] });
    await request(app)
      .post(`/api/v1/intents/${intentId}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: created.body.intent.intentSha256, rationale: 'Approved for race test' });

    // Start delayed outbound dispatch without awaiting yet.
    const dispatchPromise = request(app)
      .post(`/api/v1/intents/${intentId}/dispatch`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({})
      .then((res) => res);

    await dispatchStarted;

    // 1. Reconcile while active -> MUST fail closed (409).
    const concurrentReconcile = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_failed', note: 'Should be blocked while active.' });
    expect(concurrentReconcile.status).toBe(409);
    expect(concurrentReconcile.body.code).toBe('RECONCILIATION_REQUIRED');

    // 2. Readiness check while active -> MUST NOT mark verified_ready (409).
    const concurrentReady = await request(app)
      .post(`/api/v1/intents/${intentId}/verify-readiness`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(concurrentReady.status).toBe(409);
    expect(concurrentReady.body.code).toBe('INVALID_STATE_TRANSITION');

    // 3. Competing intent on same slot -> MUST fail closed (409 SINGLE_WRITER_CONFLICT).
    const competing = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'delayed-race-002')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: 'b'.repeat(40),
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Competing intent blocked',
      });
    expect(competing.status).toBe(409);
    expect(competing.body.code).toBe('SINGLE_WRITER_CONFLICT');

    // Let delayed dispatch resolve as unknown_reconcile (504).
    releaseDispatch();
    const dispRes = await dispatchPromise;
    expect(dispRes.status).toBe(504);

    // 4. Reconcile without prior lookup evidence -> MUST fail closed (409).
    const noLookup = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_failed', note: 'No lookup yet.' });
    expect(noLookup.status).toBe(409);
    expect(noLookup.body.code).toBe('RECONCILIATION_REQUIRED');

    // 5. After lookup returns status 'running', confirmed_failed MUST be denied; confirmed_running succeeds.
    await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile/lookup`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    const deniedFail = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_failed', note: 'Should reject running status.' });
    expect(deniedFail.status).toBe(409);

    const okRun = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-delayed-777', note: 'Matched running deploy.' });
    expect(okRun.status).toBe(200);
    expect(okRun.body.intent.status).toBe('dispatching');
  });

  it('rejects found:false, inconclusive status, and missing deployment ID during Dokploy reconciliation', async () => {
    let lookupResponse: { found: boolean; externalDeploymentId: string | null; status: string | null } = {
      found: false,
      externalDeploymentId: null,
      status: null,
    };
    const mockExecutor: DeploymentExecutorPort = {
      mode: 'dokploy',
      async dispatch() {
        return {
          outcome: 'unknown_reconcile',
          externalDeploymentId: null,
          errorCode: 'DOKPLOY_TRANSPORT_UNKNOWN',
          errorSummary: 'Ambiguous timeout.',
        };
      },
      async lookupByCorrelation() {
        return lookupResponse;
      },
    };
    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: ORIGIN,
      IDENTITY_PROVIDER: 'fixture',
      EXECUTOR_MODE: 'dokploy',
      DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org',
      DOKPLOY_API_KEY: 'dk-mock-secret',
      DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"mapped-dok-app-42"}',
      DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
      LOG_LEVEL: 'silent',
    });
    const app = createApp({
      config,
      logger: createLogger({ level: 'silent' }),
      identity: new FixtureIdentityProvider(),
      repository: new InMemoryLaunchpadRepository(),
      executor: mockExecutor,
      checkDbReady: async () => true,
    });

    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'dok-ev-check-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Evidence sufficiency test',
      });
    const intentId = created.body.intent.id as string;
    await request(app)
      .post(`/api/v1/intents/${intentId}/preflight`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({ presentConfigKeys: ['APP_ENV', 'PORT'] });
    await request(app)
      .post(`/api/v1/intents/${intentId}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: created.body.intent.intentSha256, rationale: 'Approved' });
    await request(app)
      .post(`/api/v1/intents/${intentId}/dispatch`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});

    // 1. found: false MUST NOT release single-writer lock via confirmed_failed OR confirm running.
    lookupResponse = { found: false, externalDeploymentId: null, status: null };
    await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile/lookup`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(
      (await request(app)
        .post(`/api/v1/intents/${intentId}/reconcile`)
        .set('Origin', ORIGIN)
        .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
        .send({ resolution: 'confirmed_failed', note: 'Absent record must not unlock.' })).status
    ).toBe(409);
    expect(
      (await request(app)
        .post(`/api/v1/intents/${intentId}/reconcile`)
        .set('Origin', ORIGIN)
        .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
        .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-fake-1', note: 'Absent record.' })).status
    ).toBe(409);

    // 2. found: true with empty ID or unknown status MUST reject both resolutions.
    lookupResponse = { found: true, externalDeploymentId: null, status: 'unknown' };
    await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile/lookup`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(
      (await request(app)
        .post(`/api/v1/intents/${intentId}/reconcile`)
        .set('Origin', ORIGIN)
        .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
        .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-fake-1', note: 'Missing ID.' })).status
    ).toBe(409);
    expect(
      (await request(app)
        .post(`/api/v1/intents/${intentId}/reconcile`)
        .set('Origin', ORIGIN)
        .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
        .send({ resolution: 'confirmed_failed', note: 'Unknown status.' })).status
    ).toBe(409);

    // 3. Explicit terminal failure ('error') rejects confirmed_running and allows confirmed_failed.
    lookupResponse = { found: true, externalDeploymentId: 'dok-err-42', status: 'error' };
    await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile/lookup`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(
      (await request(app)
        .post(`/api/v1/intents/${intentId}/reconcile`)
        .set('Origin', ORIGIN)
        .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
        .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-err-42', note: 'Error is not running.' })).status
    ).toBe(409);
    const okFail = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_failed', externalDeploymentId: 'dok-err-42', note: 'Confirmed error status.' });
    expect(okFail.status).toBe(200);
    expect(okFail.body.intent.status).toBe('failed');
  });

  it('fails closed with 503 EXECUTOR_UNAVAILABLE without inserting executions when EXECUTOR_MODE=disabled', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: ORIGIN,
      IDENTITY_PROVIDER: 'fixture',
      EXECUTOR_MODE: 'disabled',
      LOG_LEVEL: 'silent',
    });
    const repository = new InMemoryLaunchpadRepository();
    const app = createApp({
      config,
      logger: createLogger({ level: 'silent' }),
      identity: new FixtureIdentityProvider(),
      repository,
      executor: new DisabledDeploymentExecutor(),
      checkDbReady: async () => true,
    });

    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'disabled-hold-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Intent during Dokploy security hold',
      });
    expect(created.status).toBe(201);
    const intentId = created.body.intent.id as string;
    const intentSha256 = created.body.intent.intentSha256 as string;

    const pf = await request(app)
      .post(`/api/v1/intents/${intentId}/preflight`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ presentConfigKeys: ['APP_ENV', 'PORT'] });
    expect(pf.status).toBe(200);

    const approved = await request(app)
      .post(`/api/v1/intents/${intentId}/approve`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ expectedIntentSha256: intentSha256, rationale: 'Approved for manual hold test.' });
    expect(approved.status).toBe(200);

    const detailBefore = await request(app)
      .get(`/api/v1/intents/${intentId}`)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph');
    expect(detailBefore.body.targetMapped).toBe(false);

    const dispatched = await request(app)
      .post(`/api/v1/intents/${intentId}/dispatch`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(dispatched.status).toBe(503);
    expect(dispatched.body.code).toBe('EXECUTOR_UNAVAILABLE');

    const detailAfter = await request(app)
      .get(`/api/v1/intents/${intentId}`)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph');
    expect(detailAfter.body.intent.status).toBe('approved');
    expect(detailAfter.body.executions).toHaveLength(0);
  });

  it('fails closed on /reconcile and /reconcile/lookup for unresolved intents when EXECUTOR_MODE=disabled', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: ORIGIN,
      IDENTITY_PROVIDER: 'fixture',
      EXECUTOR_MODE: 'disabled',
      LOG_LEVEL: 'silent',
    });
    const repository = new InMemoryLaunchpadRepository();
    const app = createApp({
      config,
      logger: createLogger({ level: 'silent' }),
      identity: new FixtureIdentityProvider(),
      repository,
      executor: new DisabledDeploymentExecutor(),
      checkDbReady: async () => true,
    });

    const created = await request(app)
      .post('/api/v1/intents')
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', 'disabled-reconcile-01')
      .set('x-launchpad-test-email', 'alice.requester@dlsu.edu.ph')
      .send({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: VALID_COMMIT,
        artifactDigest: VALID_DIGEST,
        configSchemaVersion: '1.0',
        summary: 'Previously unresolved intent under security hold',
      });
    const intentId = created.body.intent.id as string;
    const intentSha256 = created.body.intent.intentSha256 as string;
    const reviewer = {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'bob.reviewer@dlsu.edu.ph',
      fullName: 'Bob Reviewer',
      positionId: 'TL',
      committeeId: 'SI',
      divisionId: 'TECH',
      coreRoles: ['reviewer'],
      launchpadRoles: ['reviewer'] as const,
      teams: ['reference-team'],
      provider: 'fixture' as const,
    };
    await repository.recordPreflight(intentId, {
      ok: true,
      checkedAt: new Date().toISOString(),
      missingKeys: [],
      routeCollisionOwner: null,
      checks: [],
    }, reviewer, 'req-pf');
    await repository.approveIntent({
      intentId,
      expectedIntentSha256: intentSha256,
      rationale: 'Approved before hold.',
      reviewer,
      requestId: 'req-app',
    });
    await repository.beginDispatch(intentId, 'corr-prev-01', 'dokploy', reviewer, 'req-disp');
    await repository.completeDispatch({
      intentId,
      correlationId: 'corr-prev-01',
      executorMode: 'dokploy',
      outcome: 'unknown_reconcile',
      externalDeploymentId: null,
      errorCode: 'DOKPLOY_TRANSPORT_UNKNOWN',
      errorSummary: 'Unresolved before disabled mode.',
      actor: reviewer,
      requestId: 'req-disp',
    });

    const lookupRes = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile/lookup`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({});
    expect(lookupRes.status).toBe(503);
    expect(lookupRes.body.code).toBe('EXECUTOR_UNAVAILABLE');

    const runRes = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_running', externalDeploymentId: 'dok-spoof-1', note: 'Attempt bypass.' });
    expect(runRes.status).toBe(503);
    expect(runRes.body.code).toBe('EXECUTOR_UNAVAILABLE');

    const failRes = await request(app)
      .post(`/api/v1/intents/${intentId}/reconcile`)
      .set('Origin', ORIGIN)
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph')
      .send({ resolution: 'confirmed_failed', note: 'Attempt bypass release lock.' });
    expect(failRes.status).toBe(503);
    expect(failRes.body.code).toBe('EXECUTOR_UNAVAILABLE');

    const after = await repository.getIntentById(intentId);
    expect(after?.status).toBe('unknown_reconcile');
  });
});
