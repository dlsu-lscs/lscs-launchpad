import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { computeIntentSha256 } from '@lscs-launchpad/shared';
import type { IdentityPrincipal } from '@lscs-launchpad/shared';
import { checkDatabaseReady, createDbPool, createDrizzleDb } from '../src/db/pool.ts';
import { PostgresLaunchpadRepository, SYNTHETIC_SERVICES } from '../src/db/repository.ts';
import * as schema from '../src/db/schema.ts';
import { runPreflight } from '../src/deploy/preflight.ts';
import { AppError } from '../src/http/errors.ts';

const DB_URL = process.env['TEST_DATABASE_URL'] ?? process.env['DATABASE_URL'] ?? '';
const describePg = DB_URL ? describe : describe.skip;

const ALICE: IdentityPrincipal = {
  id: '11111111-1111-4111-8111-111111111101',
  email: 'alice.requester@dlsu.edu.ph',
  fullName: 'Alice Requester (Synthetic)',
  positionId: 'JO',
  committeeId: 'SI',
  divisionId: 'TECH',
  coreRoles: ['member'],
  launchpadRoles: ['requester'],
  teams: ['reference-team'],
  provider: 'fixture',
};

const BOB: IdentityPrincipal = {
  id: '11111111-1111-4111-8111-111111111102',
  email: 'bob.reviewer@dlsu.edu.ph',
  fullName: 'Bob Reviewer (Synthetic)',
  positionId: 'VP',
  committeeId: 'SI',
  divisionId: 'TECH',
  coreRoles: ['member', 'admin'],
  launchpadRoles: ['reviewer', 'admin'],
  teams: ['reference-team'],
  provider: 'fixture',
};

const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);
const DIGEST_A = 'sha256:' + '1'.repeat(64);

describePg('PostgresLaunchpadRepository (real PostgreSQL 18 integration)', () => {
  const pool = createDbPool(DB_URL);
  const db = createDrizzleDb(pool);
  const repo = new PostgresLaunchpadRepository(db);

  beforeAll(async () => {
    expect(await checkDatabaseReady(pool)).toBe(true);
    await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '..', 'drizzle') });
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE TABLE audit_events, readiness_checks, deployment_executions, approval_decisions, deployment_intents, services CASCADE'
    );
    for (const s of SYNTHETIC_SERVICES) {
      await db.insert(schema.services).values({
        id: s.id,
        name: s.name,
        system: s.system,
        type: s.type,
        lifecycle: s.lifecycle,
        ownerTeam: s.ownerTeam,
        backupOwnerTeam: s.backupOwnerTeam,
        repo: s.repo,
        environment: s.environment,
        fqdnPolicy: s.fqdnPolicy,
        readinessPath: s.readinessPath,
        requiredConfigKeys: [...s.requiredConfigKeys],
        autoDeployDisabled: s.autoDeployDisabled,
        dataSource: 'synthetic_fixture',
      });
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  it('verifies migrated tables and partial unique single-writer index exist', async () => {
    const tables = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    );
    const names = tables.rows.map((r) => r.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        'approval_decisions',
        'audit_events',
        'deployment_executions',
        'deployment_intents',
        'readiness_checks',
        'services',
      ])
    );

    const idx = await pool.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE indexname = 'deployment_intents_single_active_writer_uq'"
    );
    expect(idx.rows[0]?.indexdef).toContain('unknown_reconcile');
  });

  it('enforces database single-writer under concurrent Promise.all inserts', async () => {
    const hashA = computeIntentSha256({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_A,
      artifactDigest: DIGEST_A,
      configSchemaVersion: '1.0',
    });
    const hashB = computeIntentSha256({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_B,
      artifactDigest: null,
      configSchemaVersion: '1.0',
    });

    const results = await Promise.allSettled([
      repo.createIntent({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: COMMIT_A,
        artifactDigest: DIGEST_A,
        configSchemaVersion: '1.0',
        summary: 'Concurrent intent A',
        intentSha256: hashA,
        idempotencyKey: 'pg-conc-key-001',
        requestedBy: ALICE,
        dataSource: 'database',
        requestId: 'req-conc-a',
      }),
      repo.createIntent({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: COMMIT_B,
        artifactDigest: null,
        configSchemaVersion: '1.0',
        summary: 'Concurrent intent B',
        intentSha256: hashB,
        idempotencyKey: 'pg-conc-key-002',
        requestedBy: ALICE,
        dataSource: 'database',
        requestId: 'req-conc-b',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(AppError);
    expect((rejected[0]?.reason as AppError).code).toBe('SINGLE_WRITER_CONFLICT');
  });

  it('enforces idempotency replay and conflicting key reuse', async () => {
    const hashA = computeIntentSha256({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_A,
      artifactDigest: null,
      configSchemaVersion: '1.0',
    });

    const first = await repo.createIntent({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_A,
      artifactDigest: null,
      configSchemaVersion: '1.0',
      summary: 'Idempotent intent',
      intentSha256: hashA,
      idempotencyKey: 'pg-idem-key-001',
      requestedBy: ALICE,
      dataSource: 'database',
      requestId: 'req-idem-1',
    });
    expect(first.replayed).toBe(false);

    const replay = await repo.createIntent({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_A,
      artifactDigest: null,
      configSchemaVersion: '1.0',
      summary: 'Idempotent intent',
      intentSha256: hashA,
      idempotencyKey: 'pg-idem-key-001',
      requestedBy: ALICE,
      dataSource: 'database',
      requestId: 'req-idem-2',
    });
    expect(replay.replayed).toBe(true);
    expect(replay.intent.id).toBe(first.intent.id);

    await expect(
      repo.createIntent({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: COMMIT_B,
        artifactDigest: null,
        configSchemaVersion: '1.0',
        summary: 'Conflicting key reuse',
        intentSha256: 'f'.repeat(64),
        idempotencyKey: 'pg-idem-key-001',
        requestedBy: ALICE,
        dataSource: 'database',
        requestId: 'req-idem-3',
      })
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('exercises full governed lifecycle: preflight, exact-intent approval, uncertain timeout lock, reconcile, readiness, and slot release', async () => {
    const service = await repo.getServiceById('reference-api');
    expect(service).not.toBeNull();

    const hashA = computeIntentSha256({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_A,
      artifactDigest: DIGEST_A,
      configSchemaVersion: '1.0',
    });

    const { intent } = await repo.createIntent({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_A,
      artifactDigest: DIGEST_A,
      configSchemaVersion: '1.0',
      summary: 'Full lifecycle PG test',
      intentSha256: hashA,
      idempotencyKey: 'pg-full-lifecycle-001',
      requestedBy: ALICE,
      dataSource: 'database',
      requestId: 'req-full-1',
    });

    // Self-approval denied & wrong hash denied
    await expect(
      repo.approveIntent({
        intentId: intent.id,
        expectedIntentSha256: hashA,
        rationale: 'Self attempt',
        reviewer: ALICE,
        requestId: 'req-full-self',
      })
    ).rejects.toMatchObject({ code: 'SELF_APPROVAL_DENIED' });

    await expect(
      repo.approveIntent({
        intentId: intent.id,
        expectedIntentSha256: '0'.repeat(64),
        rationale: 'Stale hash',
        reviewer: BOB,
        requestId: 'req-full-badhash',
      })
    ).rejects.toMatchObject({ code: 'INTENT_HASH_MISMATCH' });

    // Valid independent approval
    await repo.approveIntent({
      intentId: intent.id,
      expectedIntentSha256: hashA,
      rationale: 'Approved after SHA review',
      reviewer: BOB,
      requestId: 'req-full-approve',
    });

    // Concurrent double-approval rejected
    await expect(
      repo.approveIntent({
        intentId: intent.id,
        expectedIntentSha256: hashA,
        rationale: 'Second approval',
        reviewer: BOB,
        requestId: 'req-full-dup',
      })
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    // Dispatch blocked until preflight passes
    await expect(repo.beginDispatch(intent.id, 'corr-pg-001', 'fixture', BOB, 'req-nopreflight')).rejects.toMatchObject({
      code: 'PREFLIGHT_REQUIRED',
    });

    // Record passing preflight
    const report = runPreflight(service!, intent, { presentConfigKeys: ['APP_ENV', 'PORT'] });
    await repo.recordPreflight(intent.id, report, ALICE, 'req-preflight');

    // Begin dispatch -> durable in-flight execution row persisted BEFORE external call (crash recovery).
    await repo.beginDispatch(intent.id, 'corr-pg-001', 'fixture', BOB, 'req-disp-start');
    const inFlight = await repo.getIntentDetail(intent.id);
    expect(inFlight?.executions).toHaveLength(1);
    expect(inFlight?.executions[0]).toMatchObject({
      correlationId: 'corr-pg-001',
      outcome: 'unknown_reconcile',
      errorCode: 'DISPATCH_IN_FLIGHT',
    });

    // Simulate uncertain timeout -> updates existing execution row in place (zero duplicates).
    const timedOut = await repo.completeDispatch({
      intentId: intent.id,
      correlationId: 'corr-pg-001',
      executorMode: 'fixture',
      outcome: 'unknown_reconcile',
      externalDeploymentId: null,
      errorCode: 'EXECUTOR_TIMEOUT',
      errorSummary: 'Timeout simulated',
      actor: BOB,
      requestId: 'req-disp-timeout',
    });
    expect(timedOut.intent.status).toBe('unknown_reconcile');
    expect((await repo.getIntentDetail(intent.id))?.executions).toHaveLength(1);

    // Blind retry MUST be blocked while unknown_reconcile
    await expect(repo.beginDispatch(intent.id, 'corr-pg-002', 'fixture', BOB, 'req-blind-retry')).rejects.toMatchObject({
      code: 'RECONCILIATION_REQUIRED',
    });

    // Second intent on same slot MUST stay locked by DB partial unique index!
    await expect(
      repo.createIntent({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: COMMIT_B,
        artifactDigest: null,
        configSchemaVersion: '1.0',
        summary: 'Blocked while reconciling',
        intentSha256: 'e'.repeat(64),
        idempotencyKey: 'pg-blocked-slot-001',
        requestedBy: ALICE,
        dataSource: 'database',
        requestId: 'req-blocked',
      })
    ).rejects.toMatchObject({ code: 'SINGLE_WRITER_CONFLICT' });

    // Reconcile as confirmed_running -> verify wrong rev (stays dispatching) -> verify ready (releases slot)
    const reconciled = await repo.reconcileIntent({
      intentId: intent.id,
      resolution: 'confirmed_running',
      externalDeploymentId: 'dok-recovered-99',
      note: 'Found running container via deployment.all',
      actor: BOB,
      requestId: 'req-reconcile',
    });
    expect(reconciled.intent.status).toBe('dispatching');
    expect(reconciled.execution?.externalDeploymentId).toBe('dok-recovered-99');

    const badReady = await repo.recordReadinessCheck({
      intentId: intent.id,
      targetUrl: 'https://reference-api.dev.dlsu-lscs.org/readyz',
      classification: 'wrong_identity_or_revision',
      observedServiceId: 'reference-api',
      observedRevision: 'deadbeef',
      observedDigest: null,
      httpStatus: 200,
      tlsVerified: true,
      detail: 'Mismatch',
      actor: BOB,
      requestId: 'req-ready-bad',
    });
    expect(badReady.intent.status).toBe('dispatching');

    const goodReady = await repo.recordReadinessCheck({
      intentId: intent.id,
      targetUrl: 'https://reference-api.dev.dlsu-lscs.org/readyz',
      classification: 'verified_ready',
      observedServiceId: 'reference-api',
      observedRevision: COMMIT_A,
      observedDigest: DIGEST_A,
      httpStatus: 200,
      tlsVerified: true,
      detail: 'Verified',
      actor: BOB,
      requestId: 'req-ready-ok',
    });
    expect(goodReady.intent.status).toBe('verified_ready');

    // Audit trail complete & slot released for next intent
    const detail = await repo.getIntentDetail(intent.id);
    expect(detail?.executions).toHaveLength(1);
    expect(detail?.readinessChecks).toHaveLength(2);
    expect(detail?.auditEvents.length).toBeGreaterThanOrEqual(7);

    const nextIntent = await repo.createIntent({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_B,
      artifactDigest: null,
      configSchemaVersion: '1.0',
      summary: 'Next intent after slot released',
      intentSha256: 'c'.repeat(64),
      idempotencyKey: 'pg-after-release-001',
      requestedBy: ALICE,
      dataSource: 'database',
      requestId: 'req-next',
    });
    expect(nextIntent.intent.status).toBe('pending_review');
  });

  it('rejects early reconcile/readiness during DISPATCH_IN_FLIGHT, recovers stale crashes, and blocks late completeDispatch overwrites', async () => {
    const service = await repo.getServiceById('reference-api');
    expect(service).not.toBeNull();
    const crashHash = computeIntentSha256({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_B,
      artifactDigest: null,
      configSchemaVersion: '1.0',
    });
    const { intent: crashIntent } = await repo.createIntent({
      serviceId: 'reference-api',
      environment: 'development',
      repo: 'dlsu-lscs/reference-api',
      commitSha: COMMIT_B,
      artifactDigest: null,
      configSchemaVersion: '1.0',
      summary: 'Crash recovery lease test',
      intentSha256: crashHash,
      idempotencyKey: 'pg-crash-lease-001',
      requestedBy: ALICE,
      dataSource: 'database',
      requestId: 'req-crash-create',
    });
    await repo.approveIntent({
      intentId: crashIntent.id,
      expectedIntentSha256: crashHash,
      rationale: 'Approve crash test',
      reviewer: BOB,
      requestId: 'req-crash-approve',
    });
    await repo.recordPreflight(
      crashIntent.id,
      runPreflight(service!, crashIntent, { presentConfigKeys: ['APP_ENV', 'PORT'] }),
      ALICE,
      'req-crash-pf'
    );
    await repo.beginDispatch(crashIntent.id, 'corr-crash-001', 'fixture', BOB, 'req-crash-start');

    // Fresh in-flight dispatch: reconcile AND readiness check MUST fail closed.
    await expect(
      repo.reconcileIntent({
        intentId: crashIntent.id,
        resolution: 'confirmed_failed',
        externalDeploymentId: null,
        note: 'Too early — still inside grace window.',
        actor: BOB,
        requestId: 'req-crash-too-early',
      })
    ).rejects.toMatchObject({ code: 'RECONCILIATION_REQUIRED' });

    await expect(
      repo.recordReadinessCheck({
        intentId: crashIntent.id,
        targetUrl: 'https://reference-api.dev.dlsu-lscs.org/readyz',
        classification: 'verified_ready',
        observedServiceId: 'reference-api',
        observedRevision: COMMIT_B,
        observedDigest: null,
        httpStatus: 200,
        tlsVerified: true,
        detail: 'Must reject while DISPATCH_IN_FLIGHT',
        actor: BOB,
        requestId: 'req-crash-early-ready',
      })
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    // Competing intent on same slot MUST fail closed (single-writer lock held).
    await expect(
      repo.createIntent({
        serviceId: 'reference-api',
        environment: 'development',
        repo: 'dlsu-lscs/reference-api',
        commitSha: COMMIT_A,
        artifactDigest: null,
        configSchemaVersion: '1.0',
        summary: 'Competing intent while in flight',
        intentSha256: 'd'.repeat(64),
        idempotencyKey: 'pg-crash-competing-001',
        requestedBy: ALICE,
        dataSource: 'database',
        requestId: 'req-crash-competing',
      })
    ).rejects.toMatchObject({ code: 'SINGLE_WRITER_CONFLICT' });

    // Simulate genuine process crash (backdate created_at past 60s grace window).
    await pool.query(
      "UPDATE deployment_executions SET created_at = NOW() - INTERVAL '120 seconds' WHERE correlation_id = $1",
      ['corr-crash-001']
    );
    const recovered = await repo.reconcileIntent({
      intentId: crashIntent.id,
      resolution: 'confirmed_failed',
      externalDeploymentId: null,
      note: 'Recovered stale crash after verifying absent externally.',
      actor: BOB,
      requestId: 'req-crash-recover',
    });
    expect(recovered.intent.status).toBe('failed');

    // Late completeDispatch() MUST fail closed and MUST NOT overwrite reconciled state.
    await expect(
      repo.completeDispatch({
        intentId: crashIntent.id,
        correlationId: 'corr-crash-001',
        executorMode: 'fixture',
        outcome: 'dispatched',
        externalDeploymentId: 'late-ghost-deploy',
        errorCode: null,
        errorSummary: null,
        actor: BOB,
        requestId: 'req-crash-late-complete',
      })
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    const finalDetail = await repo.getIntentDetail(crashIntent.id);
    expect(finalDetail?.intent.status).toBe('failed');
    expect(finalDetail?.executions[0]?.outcome).toBe('failed');
    expect(finalDetail?.executions[0]?.reconciledAt).not.toBeNull();
  });
});
