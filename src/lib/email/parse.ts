/** Pure helpers for addresses, quoted-text stripping, opt-out and bounce detection. */

export function safeTagPart(s: string) {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** user@gmail.com + EV-01 + G001 -> user+ev-01-g001@gmail.com */
export function buildReplyTo(botAddress: string, eventCode: string, guestCode: string) {
  const [local, domain] = botAddress.toLowerCase().split("@");
  const base = local.split("+")[0];
  return `${base}+${safeTagPart(eventCode)}-${safeTagPart(guestCode)}@${domain}`;
}

export function guestTag(eventCode: string, guestCode: string) {
  return `${safeTagPart(eventCode)}-${safeTagPart(guestCode)}`;
}

/** Extract plus tags addressed to the bot from a list of recipient addresses. */
export function extractPlusTags(addresses: string[], botAddress: string): string[] {
  const [botLocal, botDomain] = botAddress.toLowerCase().split("@");
  const base = (botLocal ?? "").split("+")[0];
  const tags: string[] = [];
  for (const raw of addresses) {
    const a = raw.trim().toLowerCase().replace(/^.*</, "").replace(/>.*$/, "");
    const [local, domain] = a.split("@");
    if (!local || !domain) continue;
    if (domain !== botDomain && !(isGmailDomain(domain) && isGmailDomain(botDomain ?? ""))) continue;
    const plus = local.indexOf("+");
    if (plus === -1) continue;
    if (normaliseGmailLocal(local.slice(0, plus)) !== normaliseGmailLocal(base)) continue;
    tags.push(local.slice(plus + 1));
  }
  return tags;
}

function isGmailDomain(d: string) {
  return d === "gmail.com" || d === "googlemail.com";
}
function normaliseGmailLocal(l: string) {
  return l.replace(/\./g, "");
}

/** Canonical form for comparing addresses (gmail ignores dots and +tags). */
export function canonicalEmail(addr: string) {
  const a = addr.trim().toLowerCase();
  const [local, domain] = a.split("@");
  if (!local || !domain) return a;
  if (isGmailDomain(domain)) return `${local.split("+")[0].replace(/\./g, "")}@gmail.com`;
  return a;
}

/** Remove quoted history, signatures and forwarded headers from a reply body. */
export function stripQuoted(text: string): string {
  if (!text) return "";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    // "On Mon, 1 Dec 2026 at 10:00, Bot <x@y> wrote:" (may wrap onto the next line)
    if (/^On\b.*\bwrote:\s*$/i.test(t)) break;
    if (/^On\b.{0,200}$/i.test(t) && i + 1 < lines.length && /wrote:\s*$/i.test(lines[i + 1].trim()) && /\d|@/.test(t)) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/i.test(t)) break;
    if (/^_{5,}$/.test(t)) break;
    if (/^From:\s.+/i.test(t) && out.length > 0 && lines.slice(i + 1, i + 4).some((l) => /^(Sent|Date|To|Subject):/i.test(l.trim()))) break;
    if (/^(--|—)\s*$/.test(t)) break; // signature delimiter
    if (/^Sent from my (iPhone|iPad|Android|phone|mobile)|^Get Outlook for/i.test(t)) break;
    if (t.startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const OPT_OUT_PATTERNS: RegExp[] = [
  /\bunsubscribe\b/i,
  /\bstop\s+(e-?mailing|emails?|messaging|contacting|sending|writing|spamming)\b/i,
  /\bremove\s+me\b/i,
  /\btake\s+me\s+off\b/i,
  /\bleave\s+me\s+alone\b/i,
  /\bdo\s*n[o']?t\s+(e-?mail|contact|message|write\s+to)\s+me\b/i,
  /\bdont\s+(e-?mail|contact|message)\s+me\b/i,
  /\bno\s+more\s+(e-?mails?|messages|reminders)\b/i,
  /\bopt\s*-?\s*out\b/i,
  /^\s*stop\s*[.!]*\s*$/i,
];

/** Deterministic guardrail that runs BEFORE the AI. */
export function isOptOut(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return OPT_OUT_PATTERNS.some((re) => re.test(t));
}

export type HeaderBag = Record<string, string | undefined>;

/** Recognise delivery-failure notices so they are never treated as guest replies. */
export function isBounce(from: string, subject: string, headers: HeaderBag, contentType?: string): boolean {
  const f = from.toLowerCase();
  if (/mailer-daemon|postmaster|mail delivery (subsystem|system)/.test(f)) return true;
  if (headers["x-failed-recipients"]) return true;
  if ((contentType ?? "").toLowerCase().includes("multipart/report") && /delivery-status/i.test(contentType ?? "")) return true;
  if (/^(delivery status notification|undeliverable|undelivered mail|mail delivery failed|delivery failure|returned mail|failure notice)/i.test(subject.trim()))
    return true;
  return false;
}

export function isAutoReply(subject: string, headers: HeaderBag): boolean {
  const auto = (headers["auto-submitted"] ?? "").toLowerCase();
  if (auto && auto !== "no") return true;
  if (headers["x-autoreply"] || headers["x-autorespond"]) return true;
  if ((headers["precedence"] ?? "").toLowerCase().match(/auto_reply|bulk|junk/)) return true;
  if (/^(automatic reply|auto(-|\s)?reply|out of (the )?office|autoreply)/i.test(subject.trim())) return true;
  return false;
}

/** Pull the failed recipient addresses out of a bounce. */
export function bounceRecipients(headers: HeaderBag, body: string): string[] {
  const found = new Set<string>();
  const add = (s?: string) => {
    for (const m of (s ?? "").matchAll(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) found.add(m[0].toLowerCase());
  };
  add(headers["x-failed-recipients"]);
  for (const m of body.matchAll(/(?:Final|Original)-Recipient:\s*rfc822;\s*([^\s]+)/gi)) add(m[1]);
  if (found.size === 0) {
    const m = body.match(/(?:wasn't delivered to|could not be delivered to|delivery to the following recipient[s]? failed[^:]*:?|address not found[^\n]*\n[^\n]*?)\s*<?([A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i);
    if (m) add(m[1]);
  }
  return [...found];
}

/** Message-IDs referenced inside a bounce body (the original message's headers are usually attached). */
export function referencedMessageIds(body: string): string[] {
  return [...body.matchAll(/Message-ID:\s*(<[^>\s]+>)/gi)].map((m) => m[1]);
}
