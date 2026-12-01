import { NextResponse } from "next/server";
import { accessToken, COOKIE } from "@/middleware";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  const expected = process.env.APP_ACCESS_CODE ?? "";
  if (!expected) return NextResponse.json({ error: "APP_ACCESS_CODE is not configured on the server." }, { status: 500 });
  if ((code ?? "").trim() !== expected) return NextResponse.json({ error: "That access code is not right." }, { status: 401 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await accessToken(expected), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 14 });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE);
  return res;
}
