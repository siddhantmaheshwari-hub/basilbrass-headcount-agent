import { and, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { events, guests, inboundMessages, uploads } from "@/db/schema";
import type { AgentDeps } from "./deps";
import { logActivity, sendHostEmail } from "./send";
import { processReply, type ReplyOutcome } from "./reply";
import { closeEvent } from "./close";
import { readWorkbook } from "../excel";
import { validateWorkbook, formatIssue, type Issue } from "../validate";
import { rejectedEmail } from "../email/templates";
import { stripQuoted } from "../email/parse";

export type UploadResult =
  | { ok: true; uploadId: number; eventId: number; warnings: Issue[] }
  | { ok: false; uploadId: number; errors: Issue[]; warnings: Issue[]; hostNotified: boolean; hostEmail: string | null };

/** Validate an uploaded file. Nothing is ever sent to guests here. Rejected files email the host (if valid). */
export async function handleUpload(deps: AgentDeps, filename: string, buf: ArrayBuffer | Buffer): Promise<UploadResult> {
  let errors: Issue[] = [];
  let warnings: Issue[] = [];
  let v: ReturnType<typeof validateWorkbook> | null = null;
  try {
    const wb = await readWorkbook(buf);
    v = validateWorkbook(wb);
    errors = v.errors;
    warnings = v.warnings;
  } catch {
    errors = [{ sheet: "", message: `"${filename}" could not be opened as an Excel file. Save it as .xlsx (use the Download template button) and try again.` }];
  }

  const [up] = await deps.db
    .insert(uploads)
    .values({
      filename,
      status: errors.length ? "rejected" : "accepted",
      eventCode: v?.event.eventCode ?? null,
      hostEmail: v?.notifiableHostEmail ?? null,
      errors,
      warnings,
      guestCount: v?.guests.length ?? 0,
      createdAt: deps.now(),
    })
    .returning();

  if (errors.length || !v) {
    let hostNotified = false;
    if (v?.notifiableHostEmail) {
      const code = v.event.eventCode || "UPLOAD";
      const out = await sendHostEmail(deps, {
        eventId: null,
        uploadId: up.id,
        dedupeKey: `upload:${up.id}:rejected`,
        to: v.notifiableHostEmail,
        type: "rejected",
        built: rejectedEmail({ eventCode: code, fileName: filename, problems: errors.map(formatIssue) }),
      });
      hostNotified = out === "sent";
      await deps.db.update(uploads).set({ hostNotified }).where(eq(uploads.id, up.id));
    }
    return { ok: false, uploadId: up.id, errors, warnings, hostNotified, hostEmail: v?.notifiableHostEmail ?? null };
  }

  const e = v.event as Required<typeof v.event>;
  const [ev] = await deps.db
    .insert(events)
    .values({
      eventCode: e.eventCode,
      name: e.name,
      venueCapacity: e.venueCapacity,
      hostEmail: e.hostEmail,
      reminderGapMinutes: e.reminderGapMinutes,
      rsvpWindowMinutes: e.rsvpWindowMinutes,
      status: "validated",
      uploadId: up.id,
      warnings,
      createdAt: deps.now(),
    })
    .returning();
  await deps.db.insert(guests).values(
    v.guests.map((g) => ({ eventId: ev.id, guestCode: g.guestCode, name: g.name, email: g.email, vip: g.vip })),
  );
  await deps.db.update(uploads).set({ eventId: ev.id }).where(eq(uploads.id, up.id));
  await logActivity(deps, ev.id, "uploaded", `Guest list uploaded: ${v.guests.length} guests, capacity ${e.venueCapacity}. Waiting for the host to press Start.`);
  return { ok: true, uploadId: up.id, eventId: ev.id, warnings };
}

export class UserError extends Error {}

/** Explicit human "go". Starts the clock; the first tick sends invites. */
export async function startEvent(deps: AgentDeps, eventId: number) {
  const ev = (await deps.db.select().from(events).where(eq(events.id, eventId)))[0];
  if (!ev) throw new UserError("Event not found.");
  if (ev.status !== "validated") throw new UserError("This event has already been started.");
  const clash = await deps.db
    .select({ id: events.id })
    .from(events)
    .where(and(sql`lower(${events.eventCode}) = lower(${ev.eventCode})`, inArray(events.status, ["sending_invites", "collecting", "closing"])));
  if (clash.length) {
    throw new UserError(`Another event with ID ${ev.eventCode} is still collecting RSVPs. Close it first, or use a different event_id, so guest replies can't get mixed up.`);
  }
  const now = deps.now();
  const closes = new Date(now.getTime() + ev.rsvpWindowMinutes * 60_000);
  const r = await deps.db
    .update(events)
    .set({ status: "sending_invites", invitesStartedAt: now, windowClosesAt: closes })
    .where(and(eq(events.id, eventId), eq(events.status, "validated")))
    .returning();
  if (!r[0]) throw new UserError("This event has already been started.");
  await logActivity(deps, eventId, "started", `RSVPs started by host. Window closes at ${closes.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: deps.tz })}`);
  return r[0];
}

export async function closeNow(deps: AgentDeps, eventId: number) {
  const ev = (await deps.db.select().from(events).where(eq(events.id, eventId)))[0];
  if (!ev) throw new UserError("Event not found.");
  if (!["sending_invites", "collecting", "closing"].includes(ev.status)) throw new UserError("RSVPs are not open for this event.");
  await logActivity(deps, eventId, "manual_close", "Host closed RSVPs early");
  return closeEvent(deps, eventId);
}

/** Test console: goes through exactly the same processReply() path as real email, marked source=test. */
export async function submitTestReply(deps: AgentDeps, eventId: number, guestId: number, text: string): Promise<ReplyOutcome> {
  const ev = (await deps.db.select().from(events).where(eq(events.id, eventId)))[0];
  const g = (await deps.db.select().from(guests).where(and(eq(guests.id, guestId), eq(guests.eventId, eventId))))[0];
  if (!ev || !g) throw new UserError("Guest not found for this event.");
  if (ev.status === "validated") throw new UserError("Press Start RSVPs first — guests can only reply after invitations go out.");
  const cleaned = stripQuoted(text);
  const [row] = await deps.db
    .insert(inboundMessages)
    .values({
      dedupeKey: `test:${randomUUID()}`,
      source: "test",
      fromAddr: g.email,
      subject: `[${ev.eventCode}] Test reply`,
      rawText: text.slice(0, 20000),
      cleanedText: cleaned,
      eventId: ev.id,
      guestId: g.id,
      matchedBy: "test",
      receivedAt: deps.now(),
    })
    .returning();
  return processReply(deps, { event: ev, guest: g, text: cleaned, receivedAt: deps.now(), inboundId: row.id });
}
