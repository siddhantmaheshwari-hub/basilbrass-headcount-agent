import { NextResponse } from "next/server";
import { runTick } from "@/lib/agent/tick";
import { prodDeps } from "@/lib/agent/deps";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Called every minute by cron-job.org: GET /api/cron?key=CRON_SECRET (or Authorization: Bearer). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.CRON_SECRET || key !== process.env.CRON_SECRET) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await runTick(prodDeps()));
  } catch (e) {
    console.error(e);
    return NextResponse.json({ ran: false, error: (e as Error).message }, { status: 500 });
  }
}
