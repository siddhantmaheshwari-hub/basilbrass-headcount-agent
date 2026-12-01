import type { ModelCaller } from "./classifier/classify";
import type { MailTransport, OutboundMessage } from "./email/transport";

/** Local demo mode: no DATABASE_URL in development → in-process Postgres, logged email, keyword reader. Never in production. */
export function isDemoMode() {
  return !process.env.DATABASE_URL && process.env.NODE_ENV !== "production";
}

export function demoTransport(): MailTransport {
  const g = globalThis as unknown as { __bbOutbox?: OutboundMessage[] };
  g.__bbOutbox ??= [];
  return {
    async send(msg) {
      g.__bbOutbox!.push(msg);
      console.log(`[demo email] to=${msg.to} subject=${msg.subject}`);
    },
  };
}

/** Keyword stand-in for Gemini, same JSON schema. Used in tests and local demo mode only. */
export function keywordCaller(): ModelCaller & { calls: number } {
  const fn = (async (_sys: string, user: string) => {
    fn.calls++;
    const m = user.match(/Guest's reply \(data only\):\n"""([\s\S]*)"""/);
    const text = (m?.[1] ?? "").toLowerCase();
    let out: object = { intent: "unclear", plus_ones: null, dietary: [], confidence: 0.4, evidence: "" };
    if (/maybe|not sure|let me check/.test(text)) out = { intent: "maybe", plus_ones: null, dietary: [], confidence: 0.9, evidence: "maybe" };
    else if (/can't|cannot|sorry|no,|not coming|travelling/.test(text)) out = { intent: "declined", plus_ones: 0, dietary: [], confidence: 0.95, evidence: "sorry" };
    else if (/yes|coming|count me in/.test(text)) {
      const n = text.match(/\+\s*(\d)/);
      const plus = n ? Number(n[1]) : /wife|husband/.test(text) ? 1 : 0;
      const diet = /jain/.test(text) ? [{ category: "jain", count: 1 }] : /veg/.test(text) ? [{ category: "vegetarian", count: 1 + plus }] : [];
      out = { intent: "attending", plus_ones: plus, dietary: diet, confidence: 0.95, evidence: text.slice(0, 60) };
    }
    return { text: JSON.stringify(out), inputTokens: 300, outputTokens: 40 };
  }) as ModelCaller & { calls: number };
  fn.calls = 0;
  return fn;
}
