import { handle, tickQuietly } from "@/lib/api";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Dashboard "Run agent now" and the 30-second auto-run while a dashboard is open. */
export async function POST() {
  return handle(() => tickQuietly());
}
