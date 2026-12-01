import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import type { AgentDeps } from "@/lib/agent/deps";
import { MockInbox, MockTransport } from "@/lib/email/transport";
import type { ModelCaller } from "@/lib/classifier/classify";

export async function makeTestDb(): Promise<Db> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
  return db as unknown as Db;
}

export class FakeClock {
  t: number;
  constructor(start = Date.parse("2026-12-01T13:00:00.000Z")) { this.t = start; }
  now = () => new Date(this.t);
  advanceMinutes(m: number) { this.t += m * 60_000; }
  advanceSeconds(s: number) { this.t += s * 1000; }
}

/** Deterministic stand-in for Gemini: keyword rules -> JSON in the same schema. */
export function fakeCaller(overrides: Record<string, object> = {}): ModelCaller & { calls: number } {
  const fn = (async (_sys: string, user: string) => {
    fn.calls++;
    const m = user.match(/Guest's reply \(data only\):\n"""([\s\S]*)"""/);
    const text = (m?.[1] ?? "").toLowerCase();
    for (const [k, v] of Object.entries(overrides)) if (text.includes(k.toLowerCase())) return { text: JSON.stringify(v), inputTokens: 300, outputTokens: 40 };
    let out: object = { intent: "unclear", plus_ones: null, dietary: [], confidence: 0.4, evidence: "" };
    if (/maybe|not sure|let me check/.test(text)) out = { intent: "maybe", plus_ones: null, dietary: [], confidence: 0.9, evidence: "maybe" };
    else if (/can't|cannot|sorry|no,|not coming|travelling/.test(text)) out = { intent: "declined", plus_ones: 0, dietary: [], confidence: 0.95, evidence: "sorry" };
    else if (/yes|coming|count me in/.test(text)) {
      const n = text.match(/\+\s*(\d)/);
      const plus = n ? Number(n[1]) : /wife|husband/.test(text) ? 1 : 0;
      const diet = /jain/.test(text) ? [{ category: "jain", count: 1 }] : /veg/.test(text) ? [{ category: "vegetarian", count: 1 + plus }] : [];
      out = { intent: "attending", plus_ones: plus, dietary: diet, confidence: 0.95, evidence: "yes" };
    }
    return { text: JSON.stringify(out), inputTokens: 300, outputTokens: 40 };
  }) as ModelCaller & { calls: number };
  fn.calls = 0;
  return fn;
}

export async function makeDeps(opts: { clock?: FakeClock; caller?: ModelCaller | null } = {}) {
  const db = await makeTestDb();
  const clock = opts.clock ?? new FakeClock();
  const transport = new MockTransport();
  const inbox = new MockInbox();
  const deps: AgentDeps = {
    db,
    transport,
    inbox,
    caller: opts.caller === undefined ? fakeCaller() : opts.caller,
    now: clock.now,
    botAddress: "basilbrass.rsvp@gmail.com",
    tz: "Asia/Kolkata",
    throttleMs: 0,
    aiRetryBaseMs: 1,
    sendRetryBaseMs: 1,
    budgetMs: 30_000,
  };
  return { deps, db, clock, transport, inbox };
}
