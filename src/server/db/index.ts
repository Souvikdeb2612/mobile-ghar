import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getEnv } from "../env";
import { log } from "../log";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema> & { $client: pg.Pool };
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Anything that can run a query: the database or an open transaction. */
export type DbOrTx = Db | Tx;

type Holder = { pool: pg.Pool; db: Db };

declare global {
  var __mobileGharDb: Holder | undefined;
}

export function createDb(connectionString: string, max = 10): Holder {
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000 });
  pool.on("error", (err) => log.error("Database pool error", { error: err.message }));
  return { pool, db: drizzle(pool, { schema }) };
}

/** The shared database handle, created on first use. */
export function getDb(): Db {
  globalThis.__mobileGharDb ??= createDb(getEnv().DATABASE_URL);
  return globalThis.__mobileGharDb.db;
}

export function getPool(): pg.Pool {
  getDb();
  return globalThis.__mobileGharDb!.pool;
}

/** Lets tests and scripts point the app at another database. */
export function setDb(holder: Holder | undefined) {
  globalThis.__mobileGharDb = holder;
}

export { schema };
