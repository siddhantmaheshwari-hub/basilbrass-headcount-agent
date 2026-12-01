import { and, eq, inArray, isNotNull, lt, min, or } from "drizzle-orm";
import { emailLog, events, guests, inboundMessages, settings, unmatchedInbound, type Event, type Guest } from "@/db/schema";
import type { AgentDeps } from "./deps";
import { logActivity } from "./send";
import { processReply } from "./reply";
import type { InboundMail } from "../email/transport";
import { InboxAuthError } from "../email/transport";
import {
  bounceRecipients,
  canonicalEmail,
  extractPlusTags,
  guestTag,
  isAutoReply,
  isBounce,
  referencedMessageIds,
  stripQuoted,
} from "../email/parse";

const ACTIVE = ["sending_invites", "collecting"];

export async function getSetting(deps: AgentDeps, key: string): Promise<string | null> {
  const r = await deps.db.select().from(settings).where(eq(settings.key, key));
  return r[0]?.value ?? null;
}
export async function setSetting(deps: AgentDeps, key: string, value: string) {
  await deps.db
    .insert(settings)
    .values({ key, value, updatedAt: deps.now() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: deps.now() } });
}

type Match = { guest: Guest; event: Event; by: "plus_tag" | "in_reply_to" | "sender" };

/** Prefer an active event; otherwise the most recently created one. */
function pickBest(cands: { guest: Guest; event: Event }[]) {
  if (!cands.length) return null;
  const active = cands.filter((c) => ACTIVE.includes(c.event.status));
  const pool = active.length ? active : cands;
  return pool.sort((a, b) => b.event.id - a.event.id)[0];
}

export async function routeMail(deps: AgentDeps, mail: Pick<InboundMail, "from" | "recipients" | "inReplyTo" | "references">): Promise<Match | null> {
  // (1) plus-tag in To / Delivered-To / X-Original-To
  const tags = extractPlusTags(mail.recipients, deps.botAddress);
  if (tags.length) {
    const rows = await deps.db.select({ guest: guests, event: events }).from(guests).innerJoin(events, eq(guests.eventId, events.id));
    const cands = rows.filter((r) => tags.includes(guestTag(r.event.eventCode, r.guest.guestCode)));
    const best = pickBest(cands);
    if (best) return { ...best, by: "plus_tag" };
  }
  // (2) In-Reply-To / References -> a Message-ID we stored
  const ids = [mail.inReplyTo, ...mail.references].filter((x): x is string => !!x).map((x) => x.trim());
  if (ids.length) {
    const rows = await deps.db
      .select({ guest: guests, event: events })
      .from(emailLog)
      .innerJoin(guests, eq(emailLog.guestId, guests.id))
      .innerJoin(events, eq(guests.eventId, events.id))
      .where(and(inArray(emailLog.messageId, ids), isNotNull(emailLog.guestId)));
    const best = pickBest(rows);
    if (best) return { ...best, by: "in_reply_to" };
  }
  // (3) sender address == guest email (exact first, then gmail-canonical if unique)
  const from = mail.from.trim().toLowerCase();
  if (from) {
    const rows = await deps.db.select({ guest: guests, event: events }).from(guests).innerJoin(events, eq(guests.eventId, events.id));
    const exact = rows.filter((r) => r.guest.email === from);
    const exactActive = exact.filter((r) => ACTIVE.includes(r.event.status));
    if (exactActive.length) return { ...pickBest(exactActive)!, by: "sender" };
    const canon = canonicalEmail(from);
    const loose = rows.filter((r) => ACTIVE.includes(r.event.status) && canonicalEmail(r.guest.email) === canon);
    if (loose.length === 1) return { ...loose[0], by: "sender" };
    if (exact.length) return { ...pickBest(exact)!, by: "sender" }; // closed event -> logged as late
  }
  return null;
}

async function handleBounce(deps: AgentDeps, inboundId: number, mail: InboundMail) {
  const addrs = bounceRecipients(mail.headers, mail.text);
  const msgIds = referencedMessageIds(mail.text);
  const hits: { guest: Guest; event: Event }[] = [];
  if (msgIds.length) {
    const rows = await deps.db
      .select({ guest: guests, event: events })
      .from(emailLog)
      .innerJoin(guests, eq(emailLog.guestId, guests.id))
      .innerJoin(events, eq(guests.eventId, events.id))
      .where(inArray(emailLog.messageId, msgIds));
    hits.push(...rows);
  }
  if (addrs.length) {
    const rows = await deps.db
      .select({ guest: guests, event: events })
      .from(guests)
      .innerJoin(events, eq(guests.eventId, events.id))
      .where(inArray(guests.email, addrs));
    hits.push(...rows.filter((r) => ACTIVE.includes(r.event.status) || r.event.status === "closing"));
  }
  const seen = new Set<number>();
  for (const h of hits) {
    if (seen.has(h.guest.id)) continue;
    seen.add(h.guest.id);
    await deps.db.update(guests).set({ undeliverable: true }).where(eq(guests.id, h.guest.id));
    await deps.db.update(emailLog).set({ status: "bounced", error: "bounce notice received" }).where(and(eq(emailLog.guestId, h.guest.id), eq(emailLog.status, "sent")));
    await logActivity(deps, h.event.id, "undeliverable", `${h.guest.guestCode}: email bounced (${h.guest.email}) — marked undeliverable, will count as no reply`, h.guest.id);
  }
  const first = hits[0];
  await deps.db
    .update(inboundMessages)
    .set({ kind: "bounce", status: "processed", processedAt: deps.now(), eventId: first?.event.id ?? null, guestId: first?.guest.id ?? null, result: { failed: addrs } })
    .where(eq(inboundMessages.id, inboundId));
  if (!hits.length) {
    // bounce for a host email or an unknown address — show it, never treat it as a reply
    await deps.db.insert(unmatchedInbound).values({ inboundId, fromAddr: mail.from, subject: mail.subject, snippet: `Bounce for ${addrs.join(", ") || "unknown address"}`, reason: "bounce_unmatched", createdAt: deps.now() });
  }
}

/** Store, classify and route one inbound mail. Safe to call twice (dedupe key). */
export async function ingestMail(deps: AgentDeps, mail: InboundMail, uidValidity: string) {
  const dedupeKey = `imap:${uidValidity}:${mail.uid}`;
  const inserted = await deps.db
    .insert(inboundMessages)
    .values({
      dedupeKey,
      source: "email",
      messageId: mail.messageId,
      fromAddr: mail.from,
      toAddrs: mail.recipients.join(", ").slice(0, 1000),
      subject: mail.subject.slice(0, 500),
      inReplyTo: mail.inReplyTo,
      references: mail.references.join(" ").slice(0, 2000),
      rawText: mail.text.slice(0, 20000),
      receivedAt: mail.date,
    })
    .onConflictDoNothing({ target: inboundMessages.dedupeKey })
    .returning();
  const row = inserted[0];
  if (!row) return; // already handled

  if (mail.from.toLowerCase() === deps.botAddress) {
    await deps.db.update(inboundMessages).set({ kind: "self", status: "ignored", processedAt: deps.now() }).where(eq(inboundMessages.id, row.id));
    return;
  }
  if (isBounce(mail.from, mail.subject, mail.headers, mail.contentType)) {
    await handleBounce(deps, row.id, mail);
    return;
  }
  const match = await routeMail(deps, mail);
  if (isAutoReply(mail.subject, mail.headers)) {
    await deps.db
      .update(inboundMessages)
      .set({ kind: "auto_reply", status: "ignored", processedAt: deps.now(), eventId: match?.event.id ?? null, guestId: match?.guest.id ?? null })
      .where(eq(inboundMessages.id, row.id));
    if (match) await logActivity(deps, match.event.id, "auto_reply", `Automatic reply (e.g. out of office) from ${match.guest.guestCode} ignored`, match.guest.id);
    return;
  }
  if (!match) {
    await deps.db.update(inboundMessages).set({ kind: "unmatched", status: "ignored", processedAt: deps.now() }).where(eq(inboundMessages.id, row.id));
    await deps.db.insert(unmatchedInbound).values({
      inboundId: row.id, fromAddr: mail.from, subject: mail.subject.slice(0, 300), snippet: stripQuoted(mail.text).slice(0, 300), reason: "no_matching_guest", createdAt: deps.now(),
    });
    return;
  }
  const cleaned = stripQuoted(mail.text);
  await deps.db
    .update(inboundMessages)
    .set({ cleanedText: cleaned, eventId: match.event.id, guestId: match.guest.id, matchedBy: match.by })
    .where(eq(inboundMessages.id, row.id));
  await processReply(deps, { event: match.event, guest: match.guest, text: cleaned, receivedAt: mail.date, inboundId: row.id });
}

/** Poll the inbox once. Inbox problems never stop the rest of the tick. */
export async function pollInbox(deps: AgentDeps): Promise<{ processed: number; error?: string }> {
  if (!deps.inbox) {
    await setSetting(deps, "inbox_status", "not_configured");
    return { processed: 0, error: "inbox not configured" };
  }
  const [{ since }] = await deps.db.select({ since: min(events.invitesStartedAt) }).from(events).where(inArray(events.status, ACTIVE));
  const uidValidity = await getSetting(deps, "imap_uidvalidity");
  const lastUidRaw = await getSetting(deps, "imap_last_uid");
  try {
    const res = await deps.inbox.fetchNew({
      uidValidity,
      lastUid: lastUidRaw === null ? null : Number(lastUidRaw),
      since: since ? new Date(since) : deps.now(),
    });
    let processed = 0;
    for (const m of res.messages) {
      try {
        await ingestMail(deps, m, res.uidValidity);
        processed++;
      } catch (e) {
        console.error("ingest failed", m.uid, (e as Error).message);
      }
    }
    await setSetting(deps, "imap_uidvalidity", res.uidValidity);
    await setSetting(deps, "imap_last_uid", String(res.lastUid));
    await setSetting(deps, "inbox_status", `ok|${deps.now().toISOString()}`);
    return { processed };
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    await setSetting(deps, "inbox_status", e instanceof InboxAuthError ? `auth_failed|${msg.slice(0, 200)}` : `error|${msg.slice(0, 200)}`);
    return { processed: 0, error: msg };
  }
}

/** Retry replies that were queued because the AI was unavailable. */
export async function retryQueued(deps: AgentDeps, eventId?: number) {
  // queued_for_ai: the AI was busy. "received" + older than 2 min: a run was cut off mid-way (e.g. timeout) — never lose it.
  const stale = new Date(deps.now().getTime() - 2 * 60_000);
  const pending = or(
    eq(inboundMessages.status, "queued_for_ai"),
    and(eq(inboundMessages.status, "received"), eq(inboundMessages.kind, "reply"), isNotNull(inboundMessages.guestId), lt(inboundMessages.receivedAt, stale)),
  );
  const where = eventId ? and(pending, eq(inboundMessages.eventId, eventId)) : pending;
  const rows = await deps.db.select().from(inboundMessages).where(where).orderBy(inboundMessages.receivedAt).limit(15);
  for (const r of rows) {
    if (!r.guestId || !r.eventId) continue;
    const g = (await deps.db.select().from(guests).where(eq(guests.id, r.guestId)))[0];
    const ev = (await deps.db.select().from(events).where(eq(events.id, r.eventId)))[0];
    if (!g || !ev) continue;
    await processReply(deps, { event: ev, guest: g, text: r.cleanedText ?? "", receivedAt: r.receivedAt, inboundId: r.id, allowClosing: !!eventId });
  }
}
