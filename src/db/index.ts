import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const g = globalThis as unknown as { __bbDb?: Db | null };

/** Lazily connect to Neon (pooled, WebSocket driver so transactions work). Tests inject PGlite via setDb(). */
export function getDb(): Db {
  if (g.__bbDb) return g.__bbDb;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error(process.env.NODE_ENV !== "production" ? "Demo database not ready yet — reload in a moment." : "DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool, neonConfig } = require("@neondatabase/serverless");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/neon-serverless");
  if (typeof WebSocket !== "undefined") neonConfig.webSocketConstructor = WebSocket;
  const pool = new Pool({ connectionString: url });
  g.__bbDb = drizzle(pool, { schema }) as Db;
  return g.__bbDb;
}

export function setDb(db: Db | null) {
  g.__bbDb = db;
}

export { schema };
