import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { createLogger } from '../src/logger.ts';
import { InMemoryLaunchpadRepository } from '../src/db/repository.ts';
import { FixtureIdentityProvider } from '../src/identity/fixture-provider.ts';
import { IdentityUnavailableError } from '../src/identity/port.ts';
import type { IdentityPort } from '../src/identity/port.ts';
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
