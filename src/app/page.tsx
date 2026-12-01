import Link from "next/link";
import { getDb } from "@/db";
import { listEvents } from "@/lib/queries";
import { UploadCard } from "@/components/client";
import { STATUS_LABEL, fmtTime, minutesLeft, toneClass } from "@/lib/ui";
import { missingEnv } from "@/lib/env";
import { isDemoMode } from "@/lib/demo";

export const dynamic = "force-dynamic";

export default async function Home() {
  const demo = isDemoMode();
  const missing = missingEnv();
  if (!demo && missing.includes("DATABASE_URL")) return <Setup missing={missing} />;
  const evs = await listEvents(getDb());
  return (
    <div className="space-y-8">
      {demo ? (
        <div className="card p-4 border-brass text-sm"><b className="text-brass">Local demo mode.</b> No database or email keys are set, so data is stored locally, emails are only logged, and replies are read by a simple keyword reader instead of Gemini. Add keys to <code>.env.local</code> for the real thing.</div>
      ) : missing.length > 0 && <Setup missing={missing} compact />}
      <UploadCard />
      <section>
        <h2 className="text-lg font-semibold mb-3">Events</h2>
        {evs.length === 0 ? (
          <div className="card p-10 text-center text-muted">No events yet. Upload a guest list to get started.</div>
        ) : (
          <div className="grid gap-3">
            {evs.map((e) => {
              const left = minutesLeft(e.windowClosesAt);
              const open = e.status === "collecting" || e.status === "sending_invites";
              const pct = e.guestCount ? Math.round((e.replied / e.guestCount) * 100) : 0;
              return (
                <Link key={e.id} href={`/events/${e.id}`} className="card p-5 hover:border-brass transition grid sm:grid-cols-[1fr_auto] gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm text-brass">[{e.eventCode}]</span>
                      <span className="font-semibold">{e.name}</span>
                      <span className={`pill ${toneClass(e.status === "closed" ? "muted" : open ? "ok" : "brass")}`}>
                        {STATUS_LABEL[e.status] ?? e.status}
                        {open && left !== null && left > 0 ? ` · closes in ${left} min` : ""}
                      </span>
                    </div>
                    <div className="mt-3 h-1.5 rounded bg-line overflow-hidden max-w-md">
                      <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="text-xs text-muted mt-1">{e.replied} of {e.guestCount} replied{e.windowClosesAt ? ` · closes ${fmtTime(e.windowClosesAt)}` : ""}</p>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-semibold">{e.seats}<span className="text-muted text-base"> / {e.venueCapacity}</span></div>
                    <div className="text-xs text-muted">{e.status === "closed" ? "seats (final)" : "seats (projected)"}</div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function Setup({ missing, compact }: { missing: string[]; compact?: boolean }) {
  return (
    <div className={`card p-6 border-warn ${compact ? "" : "mt-10"}`}>
      <h2 className="font-semibold text-warn">Setup needed</h2>
      <p className="text-sm text-muted mt-1">These settings are missing on the server: <b>{missing.join(", ")}</b>. Add them to <code>.env.local</code> (or Vercel → Settings → Environment Variables) and restart.</p>
    </div>
  );
}
