import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type pg from "pg";
import type { Db } from "./index";

const LOCK = "hashtext('mobile-ghar:migrations')";

/**
 * Applies pending migrations from ./drizzle. A session advisory lock, held on
 * its own connection, makes concurrent runs (two containers starting at once)
 * wait for each other.
 */
export async function runMigrations(
  db: Db,
  pool: pg.Pool,
  migrationsFolder = path.join(process.cwd(), "drizzle"),
) {
  const client = await pool.connect();
  try {
    await client.query(`select pg_advisory_lock(${LOCK})`);
    await migrate(db, { migrationsFolder });
  } finally {
    await client.query(`select pg_advisory_unlock(${LOCK})`).catch(() => undefined);
    client.release();
  }
}
