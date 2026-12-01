import { createHash } from "node:crypto";
import { eq, sql, count } from "drizzle-orm";
import { aiCache, aiCalls, events, guests, inboundMessages, type Event, type Guest } from "@/db/schema";
import type { AgentDeps } from "./deps";
import { logActivity, sendGuestEmail } from "./send";
import { isOptOut } from "../email/parse";
import { clarificationEmail } from "../email/templates";
import {
  classifyText,
  estimateCostInr,
  PROMPT_VERSION,
  TransientAIError,
  type Classification,
} from "../classifier/classify";
import { env } from "../env";

export const AI_CALLS_PER_GUEST_CAP = 4;
const ACTIVE = ["sending_invites", "collecting"];

export type ReplyOutcome =
  | { kind: "opted_out" }
  | { kind: "attending"; plusOnes: number }
  | { kind: "declined" }
  | { kind: "clarification_sent" }
  | { kind: "unclear_final" }
  | { kind: "ignored"; reason: string }
  | { kind: "queued"; reason: string }
  | { kind: "late" };

export function cacheKey(text: string) {
  return createHash("sha256").update(`${PROMPT_VERSION}\n${text.trim().toLowerCase().replace(/\s+/g, " ")}`).digest("hex");
}

/** Classify with cache, per-event hard cap, retries, and ai_calls logging. Only the reply text is sent. */
export async function classifyForGuest(
  deps: AgentDeps,
  event: Event,
  guest: Guest,
  inboundId: number | null,
  text: string,
): Promise<{ c: Classification; cached: boolean } | { capped: true } | { unavailable: string }> {
  const key = cacheKey(text);
  const hit = await deps.db.select().from(aiCache).where(eq(aiCache.key, key));
  if (hit[0]) {
    await deps.db.insert(aiCalls).values({
      eventId: event.id, guestId: guest.id, inboundId, model: env.geminiModel, promptVersion: PROMPT_VERSION,
      cached: true, ok: true, result: hit[0].result as object, createdAt: deps.now(),
    });
    return { c: hit[0].result as Classification, cached: true };
  }

  const [{ n: guestCount }] = await deps.db.select({ n: count() }).from(guests).where(eq(guests.eventId, event.id));
  const fresh = (await deps.db.select().from(events).where(eq(events.id, event.id)))[0];
  if (fresh.aiPaused || fresh.aiCallCount >= Number(guestCount) * AI_CALLS_PER_GUEST_CAP) {
    if (!fresh.aiPaused) {
      await deps.db.update(events).set({ aiPaused: true }).where(eq(events.id, event.id));
      await logActivity(deps, event.id, "ai_paused", `Safety cap reached (${fresh.aiCallCount} AI reads for ${guestCount} guests). Automatic reading paused; remaining replies need a manual check.`);
    }
    return { capped: true };
  }
  if (!deps.caller) return { unavailable: "AI key not configured" };

  try {
    const run = await classifyText(text, deps.caller, { baseMs: deps.aiRetryBaseMs });
    for (const call of run.calls) {
      const inTok = call.response?.inputTokens ?? 0;
      const outTok = call.response?.outputTokens ?? 0;
      await deps.db.insert(aiCalls).values({
        eventId: event.id, guestId: guest.id, inboundId, model: env.geminiModel, promptVersion: PROMPT_VERSION,
        inputTokens: inTok, outputTokens: outTok, latencyMs: call.latencyMs, costInr: estimateCostInr(inTok, outTok),
        ok: !call.error, error: call.error ?? null, result: call.error ? { raw: call.response?.text?.slice(0, 500) } : run.classification,
        createdAt: deps.now(),
      });
    }
    await deps.db.update(events).set({ aiCallCount: sql`${events.aiCallCount} + ${run.calls.length}` }).where(eq(events.id, event.id));
    if (!run.malformedTwice) {
      await deps.db.insert(aiCache).values({ key, result: run.classification }).onConflictDoNothing();
    }
    return { c: run.classification, cached: false };
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    await deps.db.insert(aiCalls).values({
      eventId: event.id, guestId: guest.id, inboundId, model: env.geminiModel, promptVersion: PROMPT_VERSION,
      ok: false, error: msg.slice(0, 500), createdAt: deps.now(),
    });
    await deps.db.update(events).set({ aiCallCount: sql`${events.aiCallCount} + 1` }).where(eq(events.id, event.id));
    if (e instanceof TransientAIError) return { unavailable: msg };
    return { unavailable: msg }; // unknown errors also queue — never lose a reply
  }
}

function understoodText(c: Classification, excerpt: string) {
  const quote = excerpt.length > 140 ? excerpt.slice(0, 137) + "..." : excerpt;
  const meaning = c.intent === "maybe" ? "you're not sure yet whether you can come" : c.overrides.some((o) => o.includes("companions"))
    ? "you may be coming with others, but we couldn't tell how many"
    : "we couldn't tell whether you're coming";
  return `you wrote "${quote.replace(/\s+/g, " ")}" — we read this as: ${meaning}.`;
}

/**
 * Process one guest reply. Deterministic code decides everything; the AI only reads the text.
 * Used by BOTH real inbound email and the in-app test console (source="test").
 */
export async function processReply(
  deps: AgentDeps,
  p: { event: Event; guest: Guest; text: string; receivedAt: Date; inboundId: number | null; allowClosing?: boolean },
): Promise<ReplyOutcome> {
  const { event, inboundId } = p;
  const guest = (await deps.db.select().from(guests).where(eq(guests.id, p.guest.id)))[0];
  const text = p.text.trim();
  const finish = async (status: string, result: object) => {
    if (inboundId) await deps.db.update(inboundMessages).set({ status, result, processedAt: deps.now() }).where(eq(inboundMessages.id, inboundId));
  };

  if (!ACTIVE.includes(event.status) && !(p.allowClosing && event.status === "closing")) {
    await finish("ignored", { reason: "after close" });
    if (inboundId) await deps.db.update(inboundMessages).set({ kind: "late" }).where(eq(inboundMessages.id, inboundId));
    await logActivity(deps, event.id, "late_reply", `${guest.guestCode} replied after RSVPs closed (logged, not counted): "${text.slice(0, 80)}"`, guest.id);
    return { kind: "late" };
  }

  const excerpt = text.slice(0, 280);
  await deps.db
    .update(guests)
    .set({ firstReplyAt: guest.firstReplyAt ?? p.receivedAt, lastReplyExcerpt: excerpt, lastReplyAt: p.receivedAt })
    .where(eq(guests.id, guest.id));
  await logActivity(deps, event.id, "reply", `Reply from ${guest.guestCode}: "${text.slice(0, 100)}"`, guest.id);

  // 1. Deterministic opt-out guardrail BEFORE any AI.
  if (isOptOut(text)) {
    await applyOptOut(deps, event, guest, "matched opt-out wording");
    await finish("processed", { intent: "opt_out", by: "rule" });
    return { kind: "opted_out" };
  }

  let c: Classification;
  if (!text) {
    c = { intent: "unclear", plusOnes: 0, dietary: [], confidence: 0, evidence: "", overrides: ["empty reply"] };
  } else {
    const r = await classifyForGuest(deps, event, guest, inboundId, text);
    if ("capped" in r) {
      await deps.db.update(guests).set({ needsReview: true }).where(eq(guests.id, guest.id));
      await finish("needs_manual", { reason: "AI safety cap reached" });
      return { kind: "queued", reason: "AI cap reached — needs manual check" };
    }
    if ("unavailable" in r) {
      await finish("queued_for_ai", { reason: r.unavailable.slice(0, 300) });
      await logActivity(deps, event.id, "queued", `Reply from ${guest.guestCode} queued — reading service busy, will retry next run`, guest.id);
      return { kind: "queued", reason: r.unavailable };
    }
    c = r.c;
  }

  const lowConfidence = c.confidence < 0.85 && (c.intent === "attending" || c.intent === "declined");
  const aiFields = { aiConfidence: c.confidence, aiEvidence: c.evidence || null, needsReview: lowConfidence };

  if (c.intent === "opt_out") {
    await applyOptOut(deps, event, guest, "AI read it as a request to stop emails");
    await finish("processed", { ...c, by: "ai" });
    return { kind: "opted_out" };
  }

  if (c.intent === "attending") {
    const becameAttending = guest.status !== "attending";
    await deps.db
      .update(guests)
      .set({
        status: "attending",
        plusOnes: c.plusOnes,
        dietary: c.dietary.map((d) => ({ ...d, raw: c.evidence })),
        repliedAt: becameAttending ? p.receivedAt : guest.repliedAt ?? p.receivedAt,
        ...aiFields,
      })
      .where(eq(guests.id, guest.id));
    const diet = c.dietary.length ? `; dietary: ${c.dietary.map((d) => `${d.category} ×${d.count}`).join(", ")}` : "";
    await logActivity(deps, event.id, "classified", `${guest.guestCode} → attending, party of ${1 + c.plusOnes}${diet} (confidence ${Math.round(c.confidence * 100)}%)`, guest.id);
    await finish("processed", { ...c, by: "ai" });
    return { kind: "attending", plusOnes: c.plusOnes };
  }

  if (c.intent === "declined") {
    await deps.db
      .update(guests)
      .set({ status: "declined", plusOnes: 0, dietary: [], doNotContact: true, ...aiFields })
      .where(eq(guests.id, guest.id));
    await logActivity(deps, event.id, "classified", `${guest.guestCode} → declined (will not be emailed again)`, guest.id);
    await finish("processed", { ...c, by: "ai" });
    return { kind: "declined" };
  }

  // maybe / unclear
  if (guest.doNotContact || guest.status === "attending" || guest.status === "declined" || guest.status === "opted_out") {
    // Not decisive; keep the last decisive answer. Never email a declined / opted-out guest.
    await deps.db.update(guests).set({ needsReview: true, aiConfidence: c.confidence, aiEvidence: c.evidence || null }).where(eq(guests.id, guest.id));
    await logActivity(deps, event.id, "classified", `${guest.guestCode} sent an unclear follow-up; kept previous answer (${guest.status}) and flagged for the host`, guest.id);
    await finish("processed", { ...c, by: "ai", note: "kept previous decisive answer" });
    return { kind: "ignored", reason: "unclear follow-up after decisive answer" };
  }

  if (guest.clarificationsSent === 0 && guest.status !== "clarification_sent") {
    await deps.db
      .update(guests)
      .set({ status: "clarification_sent", clarificationsSent: 1, aiConfidence: c.confidence, aiEvidence: c.evidence || null })
      .where(eq(guests.id, guest.id));
    const fresh = (await deps.db.select().from(guests).where(eq(guests.id, guest.id)))[0];
    await sendGuestEmail(
      deps,
      event,
      fresh,
      "clarification",
      clarificationEmail({
        eventCode: event.eventCode,
        eventName: event.name,
        guestName: guest.name,
        understood: understoodText(c, text),
        closesAt: event.windowClosesAt ?? deps.now(),
        tz: deps.tz,
      }),
    );
    await logActivity(deps, event.id, "classified", `${guest.guestCode} → ${c.intent}; sent the one clarifying email`, guest.id);
    await finish("processed", { ...c, by: "ai" });
    return { kind: "clarification_sent" };
  }

  await deps.db
    .update(guests)
    .set({ status: "unclear_final", plusOnes: 0, dietary: [], aiConfidence: c.confidence, aiEvidence: c.evidence || null })
    .where(eq(guests.id, guest.id));
  await logActivity(deps, event.id, "classified", `${guest.guestCode} still unclear after clarification → counted as not attending`, guest.id);
  await finish("processed", { ...c, by: "ai" });
  return { kind: "unclear_final" };
}

async function applyOptOut(deps: AgentDeps, event: Event, guest: Guest, why: string) {
  await deps.db
    .update(guests)
    .set({ status: "opted_out", doNotContact: true, plusOnes: 0, dietary: [] })
    .where(eq(guests.id, guest.id));
  await logActivity(deps, event.id, "opted_out", `${guest.guestCode} asked not to be contacted (${why}); no more emails`, guest.id);
}
