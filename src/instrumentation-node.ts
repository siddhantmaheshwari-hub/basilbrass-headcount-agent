export async function initDemoDb() {
  if (process.env.DATABASE_URL || process.env.NODE_ENV === "production") return;
  // Local demo mode: in-process Postgres with the real migrations.
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const schema = await import("./db/schema");
  const { setDb } = await import("./db");
  const client = new PGlite("./.pglite-dev");
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  setDb(db as never);
  console.log("[demo mode] No DATABASE_URL — using local in-process Postgres at ./.pglite-dev");
}
