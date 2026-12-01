import { and, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { activity, emailLog, guests, type Event, type Guest } from "@/db/schema";
import type { AgentDeps } from "./deps";
import { SendError } from "../email/transport";
import { buildReplyTo } from "../email/parse";
import type { Built, EmailType } from "../email/templates";
import { sleep } from "../classifier/classify";

export const GUEST_EMAIL_CAPS: Record<string, number> = { invite: 1, reminder: 2, clarification: 1, waitlist: 1 };
export const MAX_EMAILS_PER_GUEST = 5;
export const HOST_TYPES = ["escalation", "final", "rejected"] as const;

export type SendOutcome = "sent" | "skipped" | "failed" | "bounced";

export function makeMessageId(botAddress: string) {
  const domain = botAddress.split("@")[1] || "basilbrass.local";
  return `<bb.${randomUUID()}@${domain}>`;
}

export async function logActivity(deps: AgentDeps, eventId: number, kind: string, message: string, guestId?: number | null) {
  await deps.db.insert(activity).values({ eventId, guestId: guestId ?? null, kind, message, createdAt: deps.now() });
}

/** Claim a dedupe slot. Returns the row to send, or null if it was already sent / is in flight. */
async function claim(
  deps: AgentDeps,
  values: typeof emailLog.$inferInsert,
  maxAttempts: number,
): Promise<typeof emailLog.$inferSelect | null> {
  const inserted = await deps.db.insert(emailLog).values(values).onConflictDoNothing({ target: emailLog.dedupeKey }).returning();
  if (inserted[0]) return inserted[0];
  const reclaimed = await deps.db
    .update(emailLog)
    .set({ status: "sending" })
    .where(and(eq(emailLog.dedupeKey, values.dedupeKey), eq(emailLog.status, "failed"), sql`${emailLog.attempts} < ${maxAttempts}`))
    .returning();
  return reclaimed[0] ?? null;
}

async function deliver(deps: AgentDeps, row: typeof emailLog.$inferSelect, attemptsNow: number): Promise<SendOutcome> {
  let lastErr: SendError | null = null;
  for (let i = 0; i < attemptsNow; i++) {
    try {
      await deps.transport.send({
        to: row.toAddr,
        subject: row.subject,
        text: row.bodyText,
        replyTo: row.replyTo ?? undefined,
        messageId: row.messageId,
      });
      await deps.db
        .update(emailLog)
        .set({ status: "sent", sentAt: deps.now(), attempts: row.attempts + i + 1, error: null })
        .where(eq(emailLog.id, row.id));
      return "sent";
    } catch (e) {
      lastErr = e instanceof SendError ? e : new SendError(String((e as Error)?.message ?? e), false);
      if (lastErr.permanent) break;
      if (i < attemptsNow - 1) await sleep(deps.sendRetryBaseMs * 2 ** i);
    }
  }
  const permanent = !!lastErr?.permanent;
  await deps.db
    .update(emailLog)
    .set({ status: permanent ? "bounced" : "failed", attempts: row.attempts + attemptsNow, error: lastErr?.message ?? "unknown" })
    .where(eq(emailLog.id, row.id));
  return permanent ? "bounced" : "failed";
}

/**
 * The ONLY way an email reaches a guest. Enforces: do-not-contact, undeliverable, per-type caps
 * (1 invite, 2 reminders, 1 clarification, 1 waitlist), max 5 per guest, subject prefix, Reply-To tag,
 * stable Message-ID, idempotency (dedupe key), and logs everything to email_log.
 */
export async function sendGuestEmail(
  deps: AgentDeps,
  event: Event,
  guest: Guest,
  type: Extract<EmailType, "invite" | "reminder" | "clarification" | "waitlist">,
  built: Built,
  seq = 1,
): Promise<SendOutcome> {
  if (guest.doNotContact) return "skipped";
  if (guest.undeliverable) return "skipped";
  if (!built.subject.startsWith(`[${event.eventCode}] `)) throw new Error("Subject must start with the event ID prefix");
  if (type !== "waitlist" && !["sending_invites", "collecting"].includes(event.status)) return "skipped";

  const prior = await deps.db
    .select({ type: emailLog.type, dedupeKey: emailLog.dedupeKey, status: emailLog.status })
    .from(emailLog)
    .where(and(eq(emailLog.guestId, guest.id), inArray(emailLog.status, ["sent", "sending", "bounced", "failed"])));
  const dedupeKey = `g:${guest.id}:${type}:${seq}`;
  const others = prior.filter((p) => p.dedupeKey !== dedupeKey);
  const sameType = others.filter((p) => p.type === type).length;
  if (sameType >= (GUEST_EMAIL_CAPS[type] ?? 0)) return "skipped";
  if (others.length >= MAX_EMAILS_PER_GUEST) return "skipped";

  const row = await claim(
    deps,
    {
      eventId: event.id,
      guestId: guest.id,
      dedupeKey,
      type,
      toAddr: guest.email,
      replyTo: buildReplyTo(deps.botAddress, event.eventCode, guest.guestCode),
      subject: built.subject,
      bodyText: built.text,
      messageId: makeMessageId(deps.botAddress),
      status: "sending",
      createdAt: deps.now(),
    },
    6,
  );
  if (!row) return "skipped";

  const outcome = await deliver(deps, row, 3);
  if (outcome === "sent") {
    const patch: Partial<typeof guests.$inferInsert> = { emailsSent: sql`${guests.emailsSent} + 1` as unknown as number, lastEmailedAt: deps.now() };
    if (type === "invite") patch.status = guest.status === "pending_invite" ? "invited" : guest.status;
    if (type === "reminder") {
      patch.remindersSent = seq;
      if (guest.status === "invited" || guest.status === "reminded_1") patch.status = seq === 1 ? "reminded_1" : "reminded_2";
    }
    await deps.db.update(guests).set(patch).where(eq(guests.id, guest.id));
    await logActivity(deps, event.id, `email_${type}`, `${labelFor(type, seq)} sent to ${guest.guestCode}`, guest.id);
  } else if (outcome === "bounced") {
    await deps.db.update(guests).set({ undeliverable: true }).where(eq(guests.id, guest.id));
    await logActivity(deps, event.id, "undeliverable", `${guest.guestCode}: email could not be delivered (${guest.email})`, guest.id);
  } else {
    await logActivity(deps, event.id, "email_failed", `${labelFor(type, seq)} to ${guest.guestCode} failed; will retry`, guest.id);
  }
  return outcome;
}

function labelFor(type: string, seq: number) {
  if (type === "reminder") return `Reminder ${seq}`;
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/** Host emails: never silently dropped. Failed sends are retried every tick until they succeed. */
export async function sendHostEmail(
  deps: AgentDeps,
  p: { eventId: number | null; uploadId?: number | null; dedupeKey: string; to: string; type: (typeof HOST_TYPES)[number]; built: Built },
): Promise<SendOutcome> {
  const row = await claim(
    deps,
    {
      eventId: p.eventId,
      uploadId: p.uploadId ?? null,
      dedupeKey: p.dedupeKey,
      type: p.type,
      toAddr: p.to,
      subject: p.built.subject,
      bodyText: p.built.text,
      messageId: makeMessageId(deps.botAddress),
      status: "sending",
      createdAt: deps.now(),
    },
    1_000_000,
  );
  if (!row) {
    const existing = await deps.db.select().from(emailLog).where(eq(emailLog.dedupeKey, p.dedupeKey));
    return existing[0]?.status === "sent" ? "sent" : "skipped";
  }
  const outcome = await deliver(deps, row, 3);
  if (p.eventId) {
    await logActivity(
      deps,
      p.eventId,
      outcome === "sent" ? `email_${p.type}` : "host_email_failed",
      outcome === "sent" ? `${p.built.subject} sent to host` : `Could not send "${p.built.subject}" to host; retrying`,
    );
  }
  return outcome;
}

/** Retry host emails that previously failed (they keep their original body and Message-ID). */
export async function retryFailedHostEmails(deps: AgentDeps) {
  const failed = await deps.db
    .select()
    .from(emailLog)
    .where(and(eq(emailLog.status, "failed"), inArray(emailLog.type, [...HOST_TYPES])));
  for (const f of failed) {
    const row = await claim(deps, { ...f, id: undefined } as typeof emailLog.$inferInsert, 1_000_000);
    if (row) await deliver(deps, row, 2);
  }
}
