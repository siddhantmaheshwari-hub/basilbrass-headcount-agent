import { env } from "../env";
import type { HeaderBag } from "./parse";

export type OutboundMessage = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  messageId: string; // "<...@domain>"
};

export class SendError extends Error {
  constructor(message: string, public permanent: boolean) {
    super(message);
  }
}

export interface MailTransport {
  send(msg: OutboundMessage): Promise<void>;
}

export type InboundMail = {
  uid: number;
  messageId: string | null;
  from: string;
  recipients: string[]; // To, Cc, Delivered-To, X-Original-To
  subject: string;
  inReplyTo: string | null;
  references: string[];
  text: string;
  headers: HeaderBag;
  contentType: string;
  date: Date;
};

export type PollResult = { uidValidity: string; lastUid: number; messages: InboundMail[] };

export interface MailInbox {
  /** Fetch messages with UID > lastUid. If lastUid is null, start from messages received at/after `since`. */
  fetchNew(state: { uidValidity: string | null; lastUid: number | null; since: Date }): Promise<PollResult>;
}

export class InboxAuthError extends Error {}

// ---------------- Gmail implementations ----------------

let cachedTransport: MailTransport | null = null;

export function gmailTransport(): MailTransport {
  if (cachedTransport) return cachedTransport;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodemailer = require("nodemailer");
  const t = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: env.gmailUser, pass: env.gmailAppPassword },
    pool: true,
    maxConnections: 1,
    connectionTimeout: 15000,
    socketTimeout: 20000,
  });
  cachedTransport = {
    async send(msg) {
      try {
        await t.sendMail({
          from: { name: "Basil & Brass RSVPs", address: env.gmailUser },
          to: msg.to,
          replyTo: msg.replyTo,
          subject: msg.subject,
          text: msg.text,
          messageId: msg.messageId,
          headers: { "X-BasilBrass-Agent": "headcount" },
        });
      } catch (e: unknown) {
        const err = e as { responseCode?: number; message?: string; code?: string };
        const code = err.responseCode ?? 0;
        // 5xx recipient rejections are permanent; auth (535) and network errors are transient/config.
        const permanent = code >= 550 && code < 560 && code !== 554 ? true : code === 553 || code === 501;
        throw new SendError(`${err.code ?? ""} ${code || ""} ${err.message ?? "send failed"}`.trim(), permanent);
      }
    },
  };
  return cachedTransport;
}

export function gmailInbox(): MailInbox {
  return {
    async fetchNew(state) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { ImapFlow } = require("imapflow");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { simpleParser } = require("mailparser");
      const client = new ImapFlow({
        host: "imap.gmail.com",
        port: 993,
        secure: true,
        auth: { user: env.gmailUser, pass: env.gmailAppPassword },
        logger: false,
        socketTimeout: 30000,
      });
      try {
        await client.connect();
      } catch (e: unknown) {
        const err = e as { authenticationFailed?: boolean; message?: string; responseText?: string };
        if (err.authenticationFailed || /auth|credentials|login/i.test(`${err.message} ${err.responseText}`)) {
          throw new InboxAuthError(err.responseText || err.message || "IMAP authentication failed");
        }
        throw e;
      }
      const lock = await client.getMailboxLock("INBOX");
      try {
        const mb = client.mailbox as { uidValidity: bigint | number; uidNext: number };
        const uidValidity = String(mb.uidValidity);
        let uids: number[] = [];
        const fresh = state.lastUid === null || state.uidValidity !== uidValidity;
        if (!fresh) {
          if (mb.uidNext - 1 > (state.lastUid ?? 0)) {
            uids = (await client.search({ uid: `${(state.lastUid ?? 0) + 1}:*` }, { uid: true })) || [];
            uids = uids.filter((u: number) => u > (state.lastUid ?? 0));
          }
        } else {
          const since = new Date(state.since.getTime() - 24 * 3600 * 1000);
          uids = (await client.search({ since }, { uid: true })) || [];
        }
        uids.sort((a, b) => a - b);
        const allFetched = uids.length <= 40;
        uids = uids.slice(0, 40); // bounded work per tick; the rest next tick
        const messages: InboundMail[] = [];
        let lastUid = fresh ? 0 : (state.lastUid ?? 0);
        for (const uid of uids) {
          const msg = await client.fetchOne(String(uid), { source: true, internalDate: true }, { uid: true });
          if (!msg || !msg.source) continue;
          const date: Date = msg.internalDate instanceof Date ? msg.internalDate : new Date(msg.internalDate ?? Date.now());
          lastUid = Math.max(lastUid, uid);
          if (fresh && date.getTime() < state.since.getTime() - 60_000) continue;
          const parsed = await simpleParser(msg.source);
          messages.push(toInbound(uid, parsed, date));
        }
        if (fresh && allFetched) lastUid = Math.max(lastUid, mb.uidNext - 1);
        return { uidValidity, lastUid, messages };
      } finally {
        lock.release();
        await client.logout().catch(() => undefined);
      }
    },
  };
}

type Parsed = {
  messageId?: string;
  from?: { value: { address?: string; name?: string }[]; text?: string };
  to?: AddrObj | AddrObj[];
  cc?: AddrObj | AddrObj[];
  subject?: string;
  inReplyTo?: string;
  references?: string | string[];
  text?: string;
  html?: string | false;
  headers: Map<string, unknown>;
};
type AddrObj = { value: { address?: string }[] };

function addrs(a?: AddrObj | AddrObj[]): string[] {
  if (!a) return [];
  const list = Array.isArray(a) ? a : [a];
  return list.flatMap((x) => x.value.map((v) => v.address ?? "")).filter(Boolean);
}

function headerStr(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(headerStr).join(", ");
  if (typeof v === "object") {
    const o = v as { value?: unknown; text?: string };
    if (typeof o.text === "string") return o.text;
    if (typeof o.value === "string") return o.value;
  }
  return String(v);
}

export function toInbound(uid: number, p: Parsed, date: Date): InboundMail {
  const headers: HeaderBag = {};
  for (const [k, v] of p.headers) headers[k.toLowerCase()] = headerStr(v);
  const deliveredTo = (headers["delivered-to"] ?? "").split(/[,\s]+/).filter((x) => x.includes("@"));
  const xOrig = (headers["x-original-to"] ?? "").split(/[,\s]+/).filter((x) => x.includes("@"));
  const refs = Array.isArray(p.references) ? p.references : p.references ? p.references.split(/\s+/) : [];
  let text = p.text ?? "";
  if (!text && p.html) text = String(p.html).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
  return {
    uid,
    messageId: p.messageId ?? null,
    from: p.from?.value?.[0]?.address?.toLowerCase() ?? p.from?.text ?? "",
    recipients: [...addrs(p.to), ...addrs(p.cc), ...deliveredTo, ...xOrig].map((x) => x.toLowerCase()),
    subject: p.subject ?? "",
    inReplyTo: p.inReplyTo ?? null,
    references: refs.filter(Boolean),
    text,
    headers,
    contentType: headers["content-type"] ?? "",
    date,
  };
}

// ---------------- Test doubles ----------------

export class MockTransport implements MailTransport {
  sent: OutboundMessage[] = [];
  failNext: { permanent: boolean; times: number } | null = null;
  failFor = new Set<string>(); // addresses that permanently fail
  async send(msg: OutboundMessage) {
    if (this.failFor.has(msg.to)) throw new SendError("550 mailbox unavailable", true);
    if (this.failNext && this.failNext.times > 0) {
      this.failNext.times--;
      throw new SendError("transient failure", this.failNext.permanent);
    }
    this.sent.push(msg);
  }
}

export class MockInbox implements MailInbox {
  queue: Omit<InboundMail, "uid">[] = [];
  private uid = 0;
  push(m: Partial<InboundMail> & { from: string; text: string }) {
    this.queue.push({
      messageId: m.messageId ?? `<in-${Math.random().toString(36).slice(2)}@test>`,
      recipients: m.recipients ?? [],
      subject: m.subject ?? "Re: RSVP",
      inReplyTo: m.inReplyTo ?? null,
      references: m.references ?? [],
      headers: m.headers ?? {},
      contentType: m.contentType ?? "text/plain",
      date: m.date ?? new Date(),
      from: m.from,
      text: m.text,
    });
  }
  async fetchNew(state: { lastUid: number | null }): Promise<PollResult> {
    const msgs = this.queue.splice(0).map((m) => ({ ...m, uid: ++this.uid }));
    return { uidValidity: "1", lastUid: msgs.length ? this.uid : (state.lastUid ?? 0), messages: msgs };
  }
}
