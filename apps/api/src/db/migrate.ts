import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../config.ts';
import { createDbPool, createDrizzleDb } from './pool.ts';
import { createLogger } from '../logger.ts';

async function main() {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel });
  const migrationUrl = config.migrationDatabaseUrl ?? config.databaseUrl;
  if (!migrationUrl) {
    throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required to run migrations.');
  }
  const pool = createDbPool(migrationUrl);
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
