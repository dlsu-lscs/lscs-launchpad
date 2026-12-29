import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { z } from 'zod';
import { createDbPool, createDrizzleDb } from './pool.ts';
import { createLogger } from '../logger.ts';

const MigrationEnvSchema = z.object({
  databaseUrl: z
    .string()
    .min(1, 'MIGRATION_DATABASE_URL or DATABASE_URL is required to run migrations.')
    .refine((v) => v.startsWith('postgres://') || v.startsWith('postgresql://'), {
      message: 'Migration database URL must use postgres:// or postgresql://.',
    }),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

function loadMigrationEnv(env: Record<string, string | undefined> = process.env) {
  const rawUrl = (env['MIGRATION_DATABASE_URL'] ?? env['DATABASE_URL'] ?? '').trim();
  const rawLevel = (env['LOG_LEVEL'] ?? '').trim() || undefined;
  const parsed = MigrationEnvSchema.safeParse({ databaseUrl: rawUrl, logLevel: rawLevel });
  if (!parsed.success) {
    const summary = parsed.error.issues.map((i) => i.message).join('; ');
    throw new Error(`Invalid migration configuration: ${summary}`);
  }
  return parsed.data;
}

async function main() {
  const cfg = loadMigrationEnv();
  const logger = createLogger({ level: cfg.logLevel });
  const pool = createDbPool(cfg.databaseUrl);
  try {
    const db = createDrizzleDb(pool);
    const migrationsFolder = path.resolve(import.meta.dirname, '..', '..', 'drizzle');
    await migrate(db, { migrationsFolder });
    logger.info({ migrationsFolder }, 'Database migrations applied');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
