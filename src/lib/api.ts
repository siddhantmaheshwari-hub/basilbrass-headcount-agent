import { NextResponse } from "next/server";
import { UserError } from "./agent/events";
import { prodDeps } from "./agent/deps";
import { runTick } from "./agent/tick";

export function ok(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export async function handle(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof UserError) return ok({ error: e.message }, 400);
    console.error(e);
    return ok({ error: (e as Error).message || "Something went wrong" }, 500);
  }
}

export function eventId(params: { id: string }) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) throw new UserError("Bad event id");
  return id;
}

/** Run a tick but never fail the calling request because of it. */
export async function tickQuietly() {
  try {
    return await runTick(prodDeps());
  } catch (e) {
    console.error("tick failed", e);
    return { ran: false, reason: (e as Error).message };
  }
}
