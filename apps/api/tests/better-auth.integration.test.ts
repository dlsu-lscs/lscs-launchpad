import path from 'node:path';
import { Writable } from 'node:stream';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { createLogger } from '../src/logger.ts';
import { checkDatabaseReady, createDbPool, createDrizzleDb } from '../src/db/pool.ts';
import { PostgresLaunchpadRepository, SYNTHETIC_SERVICES } from '../src/db/repository.ts';
import * as schema from '../src/db/schema.ts';
import { createAuth, SESSION_COOKIE_NAME } from '../src/auth/better-auth.ts';
import { createPostgresFixtureSession } from '../src/auth/fixture-session.ts';
import { FixtureIdentityProvider } from '../src/identity/fixture-provider.ts';
import { createApp } from '../src/app.ts';

const DB_URL = process.env['TEST_DATABASE_URL'] ?? process.env['DATABASE_URL'] ?? '';
const describePg = DB_URL ? describe : describe.skip;

const ORIGIN = 'http://127.0.0.1:3000';
const SECRET = 'better-auth-integration-secret-at-least-32-chars!';

function extractCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const found = list.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error(`Missing ${SESSION_COOKIE_NAME} Set-Cookie header`);
  return found;
}

describePg('Better Auth PostgreSQL integration (persistence, restart, expiration, revocation)', () => {
  const pool = createDbPool(DB_URL);
  const db = createDrizzleDb(pool);
  const repository = new PostgresLaunchpadRepository(db);
  const identity = new FixtureIdentityProvider();

  function makeStack(logLines: string[] = []) {
    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: ORIGIN,
      DATABASE_URL: DB_URL,
      BETTER_AUTH_SECRET: SECRET,
      BETTER_AUTH_URL: 'http://127.0.0.1:4100',
      SESSION_TTL_SECONDS: '3600',
      IDENTITY_PROVIDER: 'fixture',
      LOG_LEVEL: 'info',
    });
    const sink = new Writable({
      write(chunk, _enc, cb) {
        logLines.push(chunk.toString('utf8'));
        cb();
      },
    });
    const auth = createAuth(config, db, identity);
    const app = createApp({
      config,
      logger: createLogger({ level: 'info', destination: sink }),
      identity,
      repository,
      auth,
      createFixtureSession: (email) => createPostgresFixtureSession({ db, config, identity, email }),
      checkDbReady: async () => checkDatabaseReady(pool),
    });
    return { app, auth, config };
  }

  beforeAll(async () => {
    expect(await checkDatabaseReady(pool)).toBe(true);
    await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '..', 'drizzle') });
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE TABLE session, account, verification, "user", audit_events, readiness_checks, deployment_executions, approval_decisions, deployment_intents, services CASCADE'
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

  it('creates Better Auth PostgreSQL tables and mounts /api/auth/*splat', async () => {
    const tables = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining(['user', 'session', 'account', 'verification'])
    );

    const { app } = makeStack();
    const ok = await request(app).get('/api/auth/ok');
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });

    const res = await request(app)
      .post('/api/auth/sign-in/social')
      .set('Origin', ORIGIN)
      .send({ provider: 'google', callbackURL: `${ORIGIN}/services` });
    // Handled by Better Auth (returns structured PROVIDER_NOT_FOUND when Google creds are omitted).
    expect(res.body?.code).toBe('PROVIDER_NOT_FOUND');
  });

  it('persists sessions across app/auth restarts, rejects test headers, redacts logs, enforces expiration and revocation', async () => {
    const logLines: string[] = [];
    const stack1 = makeStack(logLines);

    // Core member-only is denied at fixture-session creation.
    const denied = await request(stack1.app)
      .post('/api/v1/auth/fixture-session')
      .set('Origin', ORIGIN)
      .send({ email: 'member.only@dlsu.edu.ph' });
    expect(denied.status).toBe(403);

    // Test header is STRICTLY IGNORED whenever Better Auth is mounted.
    const headerBypass = await request(stack1.app)
      .get('/api/v1/me')
      .set('x-launchpad-test-email', 'bob.reviewer@dlsu.edu.ph');
    expect(headerBypass.status).toBe(401);

    // Mint genuine PostgreSQL Better Auth session for Alice.
    const mint = await request(stack1.app)
      .post('/api/v1/auth/fixture-session')
      .set('Origin', ORIGIN)
      .set('X-Forwarded-Proto', 'https')
      .send({ email: 'alice.requester@dlsu.edu.ph' });
    expect(mint.status).toBe(200);
    expect(mint.body.authEngine).toBe('better-auth');

    const rawSetCookie = extractCookie(mint.headers['set-cookie']);
    expect(rawSetCookie).toContain('HttpOnly');
    expect(rawSetCookie).toContain('SameSite=Lax');
    expect(rawSetCookie).toContain('Path=/');
    expect(rawSetCookie).toContain('Secure');

    const cookiePair = rawSetCookie.split(';')[0]!;
    const rawCookieVal = cookiePair.slice(`${SESSION_COOKIE_NAME}=`.length);

    // Simulate process restart with brand-new Better Auth + Express instances.
    const stack2 = makeStack();
    const afterRestart = await request(stack2.app).get('/api/v1/auth/session').set('Cookie', cookiePair);
    expect(afterRestart.status).toBe(200);
    expect(afterRestart.body.authenticated).toBe(true);
    expect(afterRestart.body.authEngine).toBe('better-auth');
    expect(afterRestart.body.principal.email).toBe('alice.requester@dlsu.edu.ph');

    const meAfterRestart = await request(stack2.app).get('/api/v1/me').set('Cookie', cookiePair);
    expect(meAfterRestart.status).toBe(200);
    expect(meAfterRestart.body.principal.email).toBe('alice.requester@dlsu.edu.ph');

    // Cookie token must never leak to structured logs.
    expect(logLines.join('')).not.toContain(rawCookieVal);

    // CSRF protection on logout.
    const badLogout = await request(stack2.app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookiePair);
    expect(badLogout.status).toBe(403);
    expect(badLogout.body.code).toBe('CSRF_ORIGIN_DENIED');

    // Logout deletes the PostgreSQL session row and revokes the cookie across restarts.
    const logout = await request(stack2.app)
      .post('/api/v1/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookiePair);
    expect(logout.status).toBe(200);
    expect(extractCookie(logout.headers['set-cookie'])).toContain('Max-Age=0');

    const sessionsLeft = await db.select().from(schema.session);
    expect(sessionsLeft).toHaveLength(0);

    const stack3 = makeStack();
    const replay = await request(stack3.app).get('/api/v1/me').set('Cookie', cookiePair);
    expect(replay.status).toBe(401);

    // Expiration check: expired session row in PG is rejected.
    const mint2 = await request(stack3.app)
      .post('/api/v1/auth/fixture-session')
      .set('Origin', ORIGIN)
      .send({ email: 'bob.reviewer@dlsu.edu.ph' });
    const cookie2 = extractCookie(mint2.headers['set-cookie']).split(';')[0]!;
    await db
      .update(schema.session)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.session.userId, '11111111-1111-4111-8111-111111111102'));

    const expiredCheck = await request(stack3.app).get('/api/v1/me').set('Cookie', cookie2);
    expect(expiredCheck.status).toBe(401);
  });
});
