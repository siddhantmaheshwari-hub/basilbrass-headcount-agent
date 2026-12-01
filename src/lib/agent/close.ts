import { and, eq, inArray } from "drizzle-orm";
import { emailLog, events, guests, inboundMessages, type Event, type Guest } from "@/db/schema";
import type { AgentDeps } from "./deps";
import { logActivity, sendGuestEmail, sendHostEmail } from "./send";
import { retryQueued } from "./inbound";
import { allocateSeats, totalSeats, compareGuestCode, type AllocResult } from "../allocation";
import { aggregateDietary, formatFinalReport } from "../report";
import { escalationEmail, finalEmail, waitlistEmail } from "../email/templates";

export type Projection = {
  results: AllocResult[];
  total: number;
  dietary: { label: string; count: number }[];
  report: string;
  notes: string[];
  escalations: Guest[];
};

/** Same allocation + formatting used for the live preview and the real close. */
export function buildProjection(event: Event, gs: Guest[], extra: { queuedGuestCodes?: string[] } = {}): Projection {
  const sorted = [...gs].sort((a, b) => compareGuestCode(a.guestCode, b.guestCode));
  const results = allocateSeats(
    sorted.map((g) => ({ id: g.id, guestCode: g.guestCode, vip: g.vip, status: g.status, plusOnes: g.plusOnes, repliedAt: g.repliedAt, dietary: g.dietary })),
    event.venueCapacity,
  );
  const byId = new Map(sorted.map((g) => [g.id, g]));
  const dietary = aggregateDietary(results, new Map(sorted.map((g) => [g.id, g.dietary])));
  const escalations = results.filter((r) => r.finalStatus === "NO_REPLY" && byId.get(r.id)!.vip).map((r) => byId.get(r.id)!);

  const notes: string[] = [];
  const wait = results.filter((r) => r.finalStatus === "WAITLISTED");
  if (wait.length) notes.push(`${wait.length} guest(s) waitlisted because the venue is full: ${wait.map((w) => w.guestCode).join(", ")}.`);
  if (escalations.length) notes.push(`${escalations.length} VIP(s) did not reply and are not counted: ${escalations.map((g) => g.guestCode).join(", ")} (separate ESCALATION email sent).`);
  const und = sorted.filter((g) => g.undeliverable);
  if (und.length) notes.push(`Emails could not be delivered to: ${und.map((g) => `${g.guestCode} (${g.email})`).join(", ")}. Counted as NO_REPLY.`);
  const review = sorted.filter((g) => g.needsReview);
  if (review.length) notes.push(`Please double-check these replies (low confidence or unclear follow-up): ${review.map((g) => g.guestCode).join(", ")}.`);
  const unanswered = sorted.filter((g) => g.status === "clarification_sent");
  if (unanswered.length) notes.push(`Did not answer the clarifying email, counted as not attending: ${unanswered.map((g) => g.guestCode).join(", ")}.`);
  const opted = sorted.filter((g) => g.status === "opted_out");
  if (opted.length) notes.push(`Asked not to be contacted (counted as DECLINED): ${opted.map((g) => g.guestCode).join(", ")}.`);
  const waitNoEmail = wait.filter((w) => byId.get(w.id)!.doNotContact);
  if (waitNoEmail.length) notes.push(`Waitlisted but not emailed because they earlier declined/opted out: ${waitNoEmail.map((w) => w.guestCode).join(", ")}.`);
  if (extra.queuedGuestCodes?.length) notes.push(`Replies we could not read in time (please check manually): ${extra.queuedGuestCodes.join(", ")}.`);

  const report = formatFinalReport({ results, capacity: event.venueCapacity, dietary, notes });
  return { results, total: totalSeats(results), dietary, report, notes, escalations };
}

/**
 * Close RSVPs exactly once. The status transition to "closing" is the guard; every email has a
 * dedupe key, so a crashed close can safely resume on the next tick.
 * Order: waitlist emails -> one ESCALATION per unreplied VIP -> Final headcount.
 */
export async function closeEvent(deps: AgentDeps, eventId: number): Promise<"closed" | "pending" | "not_open"> {
  const claimed = await deps.db
    .update(events)
    .set({ status: "closing" })
    .where(and(eq(events.id, eventId), inArray(events.status, ["sending_invites", "collecting"])))
    .returning();
  let event = claimed[0];
  if (!event) {
    const cur = (await deps.db.select().from(events).where(eq(events.id, eventId)))[0];
    if (!cur || cur.status !== "closing") return "not_open";
    event = cur; // resume an interrupted close
  } else {
    await logActivity(deps, event.id, "closing", "RSVP window closed — calculating final headcount");
  }

  // Last chance for replies queued while the AI was busy (processReply needs an active status, so read them first).
  const queued = await deps.db
    .select({ guestId: inboundMessages.guestId })
    .from(inboundMessages)
    .where(and(eq(inboundMessages.eventId, event.id), inArray(inboundMessages.status, ["queued_for_ai", "needs_manual"])));
  if (queued.length) {
    await retryQueued(deps, event.id).catch(() => undefined);
  }

  let gs = await deps.db.select().from(guests).where(eq(guests.eventId, event.id));
  const stillQueued = await deps.db
    .select({ guestId: inboundMessages.guestId })
    .from(inboundMessages)
    .where(and(eq(inboundMessages.eventId, event.id), inArray(inboundMessages.status, ["queued_for_ai", "needs_manual"])));
  const queuedCodes = gs.filter((g) => stillQueued.some((q) => q.guestId === g.id)).map((g) => g.guestCode);

  // Freeze the result the first time; a resumed close re-uses the stored allocation.
  let proj: Projection;
  if (!event.finalReport) {
    proj = buildProjection(event, gs, { queuedGuestCodes: queuedCodes });
    for (const r of proj.results) {
      await deps.db.update(guests).set({ finalStatus: r.finalStatus, seats: r.seats }).where(eq(guests.id, r.id));
    }
    await deps.db.update(events).set({ finalReport: proj.report, finalTotal: proj.total }).where(eq(events.id, event.id));
    event = { ...event, finalReport: proj.report, finalTotal: proj.total };
    gs = await deps.db.select().from(guests).where(eq(guests.eventId, event.id));
  } else {
    proj = buildProjection(event, gs, { queuedGuestCodes: queuedCodes });
  }

  // (1) waitlist emails
  for (const g of gs.filter((x) => x.finalStatus === "WAITLISTED")) {
    await sendGuestEmail(deps, event, g, "waitlist", waitlistEmail({ eventCode: event.eventCode, eventName: event.name, guestName: g.name, partySize: 1 + g.plusOnes }));
  }

  // (2) escalations, one per unreplied VIP, before the final email
  let escalationsDone = true;
  for (const g of gs.filter((x) => x.vip && x.finalStatus === "NO_REPLY")) {
    const out = await sendHostEmail(deps, {
      eventId: event.id,
      dedupeKey: `e:${event.id}:escalation:${g.guestCode}`,
      to: event.hostEmail,
      type: "escalation",
      built: escalationEmail({
        eventCode: event.eventCode, eventName: event.name, guestCode: g.guestCode, guestName: g.name, guestEmail: g.email,
        emailsSent: g.emailsSent, undeliverable: g.undeliverable,
      }),
    });
    if (out !== "sent") escalationsDone = false;
  }
  if (!escalationsDone) return "pending";

  // (3) the one Final headcount email
  const out = await sendHostEmail(deps, {
    eventId: event.id,
    dedupeKey: `e:${event.id}:final`,
    to: event.hostEmail,
    type: "final",
    built: finalEmail({ eventCode: event.eventCode, report: event.finalReport! }),
  });
  if (out !== "sent") return "pending";

  await deps.db.update(events).set({ status: "closed", closedAt: deps.now() }).where(eq(events.id, event.id));
  await logActivity(deps, event.id, "closed", `Final headcount sent to host: ${event.finalTotal} / ${event.venueCapacity}`);
  return "closed";
}

export async function hostEmailProblems(deps: AgentDeps, eventId: number) {
  return deps.db
    .select()
    .from(emailLog)
    .where(and(eq(emailLog.eventId, eventId), eq(emailLog.status, "failed"), inArray(emailLog.type, ["escalation", "final"])));
}
