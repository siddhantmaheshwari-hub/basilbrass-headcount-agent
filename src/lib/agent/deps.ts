import { getDb, type Db } from "@/db";
import { env } from "../env";
import { gmailInbox, gmailTransport, type MailInbox, type MailTransport } from "../email/transport";
import { geminiCaller, type ModelCaller } from "../classifier/classify";
import { demoTransport, isDemoMode, keywordCaller } from "../demo";

export type AgentDeps = {
  db: Db;
  transport: MailTransport;
  inbox: MailInbox | null;
  caller: ModelCaller | null;
  now: () => Date;
  botAddress: string;
  tz: string;
  throttleMs: number;
  aiRetryBaseMs: number;
  sendRetryBaseMs: number;
  /** soft time budget for one tick (ms) so we stay under the 60s serverless limit */
  budgetMs: number;
};

export function prodDeps(): AgentDeps {
  const demo = isDemoMode();
  const hasGmail = !!(env.gmailUser && env.gmailAppPassword);
  return {
    db: getDb(),
    transport: demo && !hasGmail ? demoTransport() : gmailTransport(),
    inbox: hasGmail ? gmailInbox() : null,
    caller: env.geminiApiKey ? geminiCaller(env.geminiApiKey, env.geminiModel) : demo ? keywordCaller() : null,
    now: () => new Date(),
    botAddress: env.gmailUser || "basilbrass.demo@gmail.com",
    tz: env.timezone,
    throttleMs: 400,
    aiRetryBaseMs: 1000,
    sendRetryBaseMs: 700,
    budgetMs: 45_000,
  };
}
