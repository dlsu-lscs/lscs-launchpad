import { loadConfig } from '../config.ts';
import { createDbPool, createDrizzleDb } from './pool.ts';
import { SYNTHETIC_SERVICES } from './repository.ts';
import * as schema from './schema.ts';

/** Idempotent seed for nonproduction local databases (synthetic services only). */
async function main() {
  const config = loadConfig();
  if (config.nodeEnv === 'production') {
    throw new Error('Synthetic seed script is forbidden in production.');
  }
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required to seed PostgreSQL.');
  }
  const pool = createDbPool(config.databaseUrl);
  try {
    const db = createDrizzleDb(pool);
    for (const s of SYNTHETIC_SERVICES) {
      await db
        .insert(schema.services)
        .values({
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
        })
        .onConflictDoNothing({ target: schema.services.id });
    }
    console.log(`Seeded ${SYNTHETIC_SERVICES.length} synthetic service(s) (idempotent).`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
