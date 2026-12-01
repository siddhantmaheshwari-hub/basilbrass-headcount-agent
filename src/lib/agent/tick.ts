import { and, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { events, guests, settings, type Event } from "@/db/schema";
import type { AgentDeps } from "./deps";
import { logActivity, retryFailedHostEmails, sendGuestEmail } from "./send";
import { pollInbox, retryQueued } from "./inbound";
import { closeEvent } from "./close";
import { inviteEmail, reminderEmail } from "../email/templates";
import { sleep } from "../classifier/classify";

const LOCK_KEY = "tick_lock";
const LOCK_TTL_MS = 90_000;

/**
 * Cross-instance mutex. A lease row in `settings` claimed with one atomic upsert: works through
 * Neon's pooled (PgBouncer) endpoint and the HTTP/WebSocket drivers, where session-level
 * pg_try_advisory_lock is unreliable. Expires automatically if a function is killed.
 */
export async function acquireTickLock(deps: AgentDeps): Promise<string | null> {
  const token = randomUUID();
  const nowIso = new Date().toISOString();
  const value = `${new Date(Date.now() + LOCK_TTL_MS).toISOString()}|${token}`;
  const r = await deps.db
    .insert(settings)
    .values({ key: LOCK_KEY, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt: new Date() },
      setWhere: sql`split_part(${settings.value}, '|', 1) < ${nowIso}`,
    })
    .returning();
  return r[0]?.value === value ? token : null;
}

export async function releaseTickLock(deps: AgentDeps, token: string) {
  await deps.db
    .update(settings)
    .set({ value: `1970-01-01T00:00:00.000Z|released` })
    .where(and(eq(settings.key, LOCK_KEY), sql`split_part(${settings.value}, '|', 2) = ${token}`));
}

export function reminderDue(
  g: { status: string; doNotContact: boolean; undeliverable: boolean; remindersSent: number; lastEmailedAt: Date | null },
  now: Date,
  gapMinutes: number,
  closesAt: Date | null,
): number | null {
  if (!["invited", "reminded_1"].includes(g.status)) return null;
  if (g.doNotContact || g.undeliverable) return null;
  if (g.remindersSent >= 2) return null;
  if (!g.lastEmailedAt) return null;
  if (closesAt && now.getTime() >= closesAt.getTime()) return null;
  if (now.getTime() - g.lastEmailedAt.getTime() < gapMinutes * 60_000) return null;
  return g.remindersSent + 1;
}

async function sendInvites(deps: AgentDeps, event: Event, deadline: number) {
  const pending = await deps.db
    .select()
    .from(guests)
    .where(and(eq(guests.eventId, event.id), eq(guests.status, "pending_invite"), eq(guests.undeliverable, false)));
  pending.sort((a, b) => a.guestCode.localeCompare(b.guestCode, undefined, { numeric: true }));
  for (const g of pending) {
    if (Date.now() > deadline) return false;
    await sendGuestEmail(
      deps,
      event,
      g,
      "invite",
      inviteEmail({ eventCode: event.eventCode, eventName: event.name, guestName: g.name, closesAt: event.windowClosesAt!, tz: deps.tz }),
    );
    if (deps.throttleMs) await sleep(deps.throttleMs);
  }
  const left = await deps.db
    .select({ id: guests.id })
    .from(guests)
    .where(and(eq(guests.eventId, event.id), eq(guests.status, "pending_invite"), eq(guests.undeliverable, false)));
  if (left.length === 0 && event.status === "sending_invites") {
    await deps.db.update(events).set({ status: "collecting" }).where(and(eq(events.id, event.id), eq(events.status, "sending_invites")));
    await logActivity(deps, event.id, "collecting", "All invitations sent — now collecting replies");
  }
  return true;
}

async function sendReminders(deps: AgentDeps, event: Event, deadline: number) {
  const now = deps.now();
  const gs = await deps.db.select().from(guests).where(and(eq(guests.eventId, event.id), inArray(guests.status, ["invited", "reminded_1"])));
  for (const g of gs) {
    if (Date.now() > deadline) return;
    const n = reminderDue(g, now, event.reminderGapMinutes, event.windowClosesAt);
    if (!n) continue;
    await sendGuestEmail(
      deps,
      event,
      g,
      "reminder",
      reminderEmail({ eventCode: event.eventCode, eventName: event.name, guestName: g.name, closesAt: event.windowClosesAt!, tz: deps.tz, n }),
      n,
    );
    if (deps.throttleMs) await sleep(deps.throttleMs);
  }
}

export type TickReport = { ran: boolean; reason?: string; inbox?: { processed: number; error?: string }; closed: string[]; events: number };

/** One idempotent agent step. Safe to call concurrently (lease lock) and repeatedly (dedupe keys). */
export async function runTick(deps: AgentDeps): Promise<TickReport> {
  const token = await acquireTickLock(deps);
  if (!token) return { ran: false, reason: "another run is in progress", closed: [], events: 0 };
  const deadline = Date.now() + deps.budgetMs;
  const closed: string[] = [];
  try {
    await retryFailedHostEmails(deps);

    let active = await deps.db.select().from(events).where(inArray(events.status, ["sending_invites", "collecting", "closing"]));

    // 1. invitations
    for (const ev of active.filter((e) => e.status === "sending_invites")) await sendInvites(deps, ev, deadline);

    // 2. inbox
    let inbox: TickReport["inbox"];
    if (active.length) {
      inbox = await pollInbox(deps);
      await retryQueued(deps);
    }

    // 3. reminders, 4. close
    active = await deps.db.select().from(events).where(inArray(events.status, ["sending_invites", "collecting", "closing"]));
    for (const ev of active) {
      const now = deps.now();
      if (ev.status === "closing" || (ev.windowClosesAt && now.getTime() >= ev.windowClosesAt.getTime())) {
        const r = await closeEvent(deps, ev.id);
        if (r === "closed") closed.push(ev.eventCode);
        continue;
      }
      await sendReminders(deps, ev, deadline);
    }
    return { ran: true, inbox, closed, events: active.length };
  } finally {
    await releaseTickLock(deps, token);
  }
}
