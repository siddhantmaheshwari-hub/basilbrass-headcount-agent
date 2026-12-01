import { desc, eq, sql, inArray } from "drizzle-orm";
import { activity, aiCalls, emailLog, events, guests, settings, unmatchedInbound, uploads, inboundMessages } from "@/db/schema";
import type { Db } from "@/db";
import { buildProjection } from "./agent/close";

export async function inboxStatus(db: Db) {
  const r = await db.select().from(settings).where(eq(settings.key, "inbox_status"));
  const v = r[0]?.value ?? "";
  const [state, detail] = v.split("|");
  return { state: state || "unknown", detail: detail ?? "" };
}

export async function listEvents(db: Db) {
  const evs = await db.select().from(events).orderBy(desc(events.id));
  const gs = evs.length ? await db.select().from(guests).where(inArray(guests.eventId, evs.map((e) => e.id))) : [];
  return evs.map((e) => {
    const mine = gs.filter((g) => g.eventId === e.id);
    const replied = mine.filter((g) => g.firstReplyAt).length;
    const seats = e.status === "closed" ? (e.finalTotal ?? 0) : buildProjection(e, mine).total;
    return { ...e, guestCount: mine.length, replied, seats };
  });
}

export async function getEventView(db: Db, id: number) {
  const ev = (await db.select().from(events).where(eq(events.id, id)))[0];
  if (!ev) return null;
  const gs = await db.select().from(guests).where(eq(guests.eventId, id));
  const proj = buildProjection(ev, gs);
  const acts = await db.select().from(activity).where(eq(activity.eventId, id)).orderBy(desc(activity.id)).limit(80);
  const mails = await db
    .select({ id: emailLog.id, type: emailLog.type, to: emailLog.toAddr, subject: emailLog.subject, status: emailLog.status, sentAt: emailLog.sentAt, guestId: emailLog.guestId, error: emailLog.error })
    .from(emailLog)
    .where(eq(emailLog.eventId, id))
    .orderBy(desc(emailLog.id));
  const [cost] = await db
    .select({ inr: sql<number>`coalesce(sum(${aiCalls.costInr}),0)`, n: sql<number>`count(*)` })
    .from(aiCalls)
    .where(eq(aiCalls.eventId, id));
  const lastReplies = await db
    .select({ guestId: inboundMessages.guestId, text: inboundMessages.cleanedText, source: inboundMessages.source, at: inboundMessages.receivedAt })
    .from(inboundMessages)
    .where(eq(inboundMessages.eventId, id))
    .orderBy(desc(inboundMessages.id));
  return {
    event: ev,
    guests: gs.sort((a, b) => a.guestCode.localeCompare(b.guestCode, undefined, { numeric: true })),
    projection: { results: proj.results, total: proj.total, dietary: proj.dietary, report: proj.report, escalations: proj.escalations.map((g) => g.guestCode) },
    activity: acts,
    emails: mails,
    aiCost: { inr: Number(cost?.inr ?? 0), calls: Number(cost?.n ?? 0) },
    replies: lastReplies,
    inbox: await inboxStatus(db),
  };
}
export type EventView = NonNullable<Awaited<ReturnType<typeof getEventView>>>;

export async function insights(db: Db) {
  const evs = await listEvents(db);
  const closed = evs.filter((e) => e.status === "closed");
  const [cost] = await db.select({ inr: sql<number>`coalesce(sum(${aiCalls.costInr}),0)`, n: sql<number>`count(*)` }).from(aiCalls);
  const unmatched = await db.select().from(unmatchedInbound).orderBy(desc(unmatchedInbound.id)).limit(30);
  const rejected = await db.select().from(uploads).where(eq(uploads.status, "rejected")).orderBy(desc(uploads.id)).limit(20);
  const replyRate = evs.filter((e) => e.status !== "validated" && e.guestCount).map((e) => e.replied / e.guestCount);
  const withTurnout = closed.filter((e) => e.actualTurnout != null && e.finalTotal != null);
  const accurate = withTurnout.filter((e) => Math.abs((e.actualTurnout! - e.finalTotal!) / Math.max(1, e.actualTurnout!)) <= 0.05).length;
  return {
    eventsRun: evs.filter((e) => e.status !== "validated").length,
    closed: closed.length,
    avgReplyRate: replyRate.length ? replyRate.reduce((a, b) => a + b, 0) / replyRate.length : null,
    aiCostInr: Number(cost?.inr ?? 0),
    aiCalls: Number(cost?.n ?? 0),
    // Baseline: 1 in 3 events wrong at ₹40–60k → ₹16,667 expected loss per event (midpoint ₹50k / 3).
    lossesAvoidedInr: closed.length * Math.round(50000 / 3),
    turnoutChecked: withTurnout.length,
    accurate,
    unmatched,
    rejected,
    inbox: await inboxStatus(db),
  };
}
