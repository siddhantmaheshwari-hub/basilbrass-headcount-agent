import { handle } from "@/lib/api";
import { env } from "@/lib/env";
import { geminiCaller } from "@/lib/classifier/classify";
import { runEval } from "@/lib/classifier/eval";
import { UserError } from "@/lib/agent/events";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST() {
  return handle(async () => {
    if (!env.geminiApiKey) throw new UserError("GEMINI_API_KEY is not configured.");
    return runEval(geminiCaller(env.geminiApiKey, env.geminiModel), 8);
  });
}
