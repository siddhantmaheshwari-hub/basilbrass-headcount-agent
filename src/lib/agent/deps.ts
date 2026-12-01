import { getDb, type Db } from "@/db";
import { env } from "../env";
import { gmailInbox, gmailTransport, type MailInbox, type MailTransport } from "../email/transport";
import { geminiCaller, type ModelCaller } from "../classifier/classify";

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
  return {
    db: getDb(),
    transport: gmailTransport(),
    inbox: env.gmailUser && env.gmailAppPassword ? gmailInbox() : null,
    caller: env.geminiApiKey ? geminiCaller(env.geminiApiKey, env.geminiModel) : null,
    now: () => new Date(),
    botAddress: env.gmailUser,
    tz: env.timezone,
    throttleMs: 400,
    aiRetryBaseMs: 1000,
    sendRetryBaseMs: 700,
    budgetMs: 45_000,
  };
}
