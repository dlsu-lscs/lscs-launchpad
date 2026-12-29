import { loadConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { checkDatabaseReady, createDbPool, createDrizzleDb } from './db/pool.ts';
import { InMemoryLaunchpadRepository, PostgresLaunchpadRepository } from './db/repository.ts';
import type { LaunchpadRepository } from './db/repository.ts';
import { createAuth } from './auth/better-auth.ts';
import { createPostgresFixtureSession } from './auth/fixture-session.ts';
import { CoreV3IdentityProvider, createCoreV3TeamResolver } from './identity/core-v3-provider.ts';
import { FixtureIdentityProvider } from './identity/fixture-provider.ts';
import type { IdentityPort } from './identity/port.ts';
import { DisabledDeploymentExecutor, DokployHttpExecutor, FixtureDeploymentExecutor } from './deploy/executor.ts';
import type { DeploymentExecutorPort } from './deploy/executor.ts';
import { createApp } from './app.ts';

const config = loadConfig();
const logger = createLogger({ level: config.logLevel });

const pool = config.databaseUrl ? createDbPool(config.databaseUrl) : null;
const db = pool ? createDrizzleDb(pool) : null;
const repository: LaunchpadRepository = db
  ? new PostgresLaunchpadRepository(db)
  : new InMemoryLaunchpadRepository();

const identity: IdentityPort =
  config.identityProvider === 'core-v3'
    ? new CoreV3IdentityProvider({
        baseUrl: config.coreApiUrl!,
        apiKey: config.coreApiKey!,
        teamResolver: createCoreV3TeamResolver(config.coreV3TeamMap),
      })
    : new FixtureIdentityProvider();

// Canonical Better Auth instance backed by PostgreSQL whenever DATABASE_URL is configured.
const auth = db ? createAuth(config, db, identity) : undefined;
const createFixtureSession =
  db && config.nodeEnv !== 'production' && config.identityProvider === 'fixture' && identity.mode === 'fixture'
    ? (email: string) => createPostgresFixtureSession({ db, config, identity, email })
    : undefined;

// Wire executor strictly from validated runtime config (no silent fixture fallback).
const executor: DeploymentExecutorPort =
  config.executorMode === 'dokploy'
    ? new DokployHttpExecutor({
        baseUrl: config.dokployApiUrl!,
        apiKey: config.dokployApiKey!,
      })
    : config.executorMode === 'disabled'
      ? new DisabledDeploymentExecutor()
      : new FixtureDeploymentExecutor();

const app = createApp({
  config,
  logger,
  identity,
  repository,
  auth,
  createFixtureSession,
  executor,
  checkDbReady: async () => (pool ? checkDatabaseReady(pool) : true),
});

const server = app.listen(config.port, config.host, () => {
  logger.info(
    {
      host: config.host,
      port: config.port,
      nodeEnv: config.nodeEnv,
      identityProvider: identity.mode,
      authEngine: auth ? 'better-auth' : 'test-seam',
      googleOAuthConfigured: Boolean(config.googleClientId && config.googleClientSecret),
      executorMode: executor.mode,
      mappedServicesCount: Object.keys(config.dokployAppMap).length,
      requireArtifactDigest: config.requireArtifactDigest,
      persistence: pool ? 'postgresql' : 'in_memory_synthetic',
    },
    'LSCS Launchpad API listening'
  );
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down gracefully');
  server.close(async () => {
    if (pool) await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });
