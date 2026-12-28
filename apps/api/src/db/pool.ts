import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

const { Pool } = pg;

export function createDbPool(databaseUrl: string): pg.Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 5000,
  });
}

export function createDrizzleDb(pool: pg.Pool) {
  return drizzle({ client: pool, schema, casing: 'snake_case' });
}

export type LaunchpadDb = ReturnType<typeof createDrizzleDb>;

export async function checkDatabaseReady(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
