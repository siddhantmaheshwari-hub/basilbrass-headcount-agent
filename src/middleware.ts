import { NextResponse, type NextRequest } from "next/server";

export const COOKIE = "bb_access";

export async function accessToken(code: string) {
  const data = new TextEncoder().encode(`basilbrass:${code}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The access-code login is off unless REQUIRE_ACCESS_CODE=true. /api/cron is always protected by CRON_SECRET. */
export function accessGateOn() {
  return process.env.REQUIRE_ACCESS_CODE === "true";
}

export function accessCode() {
  return process.env.APP_ACCESS_CODE || (process.env.NODE_ENV !== "production" ? "demo" : "");
}

const PUBLIC = ["/login", "/api/login", "/api/cron", "/BasilBrass_Input_Template.xlsx"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p)) || pathname.startsWith("/_next") || pathname === "/favicon.ico") return NextResponse.next();
  if (!accessGateOn()) return NextResponse.next(); // login switched off (default for this project)
  const code = accessCode();
  const cookie = req.cookies.get(COOKIE)?.value;
  if (code && cookie === (await accessToken(code))) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in with the access code." }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
