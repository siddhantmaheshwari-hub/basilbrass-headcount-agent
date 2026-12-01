import { eq } from "drizzle-orm";
import { handle, eventId, tickQuietly } from "@/lib/api";
import { prodDeps } from "@/lib/agent/deps";
import { getEventView } from "@/lib/queries";
import { closeNow, startEvent, submitTestReply, UserError } from "@/lib/agent/events";
import { events } from "@/db/schema";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  return handle(async () => {
    const v = await getEventView(prodDeps().db, eventId(await ctx.params));
    if (!v) throw new UserError("Event not found");
    return v;
  });
}

/** Actions: start | close | test_reply | turnout */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const id = eventId(await ctx.params);
    const body = (await req.json().catch(() => ({}))) as { action?: string; guestId?: number; text?: string; turnout?: number | null };
    const deps = prodDeps();
    switch (body.action) {
      case "start": {
        await startEvent(deps, id);
        const tick = await tickQuietly(); // send invitations right away
        return { ok: true, tick };
      }
      case "close":
        return { ok: true, result: await closeNow(deps, id) };
      case "test_reply": {
        if (!body.guestId || !body.text?.trim()) throw new UserError("Pick a guest and type a reply.");
        return { ok: true, outcome: await submitTestReply(deps, id, body.guestId, body.text) };
      }
      case "turnout": {
        const t = body.turnout == null || (body.turnout as unknown) === "" ? null : Math.round(Number(body.turnout));
        if (t !== null && (!Number.isFinite(t) || t < 0)) throw new UserError("Turnout must be a number of people.");
        await deps.db.update(events).set({ actualTurnout: t }).where(eq(events.id, id));
        return { ok: true };
      }
      default:
        throw new UserError("Unknown action");
    }
  });
}
