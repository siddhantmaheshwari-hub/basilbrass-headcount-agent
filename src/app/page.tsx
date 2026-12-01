import Link from "next/link";
import Image from "next/image";
import { FileSpreadsheet, MailCheck, ClipboardCheck } from "lucide-react";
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
      <section className="hero">
        <Image src="/images/conference.jpg" alt="" fill priority sizes="(max-width: 1152px) 100vw, 1152px" className="object-cover object-[center_70%]" />
        <div className="hero-shade" />
        <div className="relative p-6 sm:p-10 max-w-xl text-white">
          <p className="text-xs uppercase tracking-[0.2em] text-[#e2c48f]">Basil &amp; Brass · RSVP agent</p>
          <h1 className="font-serif text-4xl sm:text-5xl leading-tight mt-2">Upload a guest list. Get a headcount you can trust.</h1>
          <p className="mt-3 text-white/80 text-sm sm:text-base">The agent emails every guest, chases non-repliers, reads their replies and seats people within capacity. You get one clear Final headcount email.</p>
        </div>
      </section>

      <section className="grid sm:grid-cols-3 gap-3">
        {[
          [FileSpreadsheet, "1. Upload", "Drop the Excel guest list. We check it before anyone is emailed."],
          [MailCheck, "2. Guests reply", "Invites, up to 2 reminders and one clarifying question, all automatic."],
          [ClipboardCheck, "3. Final headcount", "VIPs first, plus-ones counted, capacity never exceeded. Sent to you."],
        ].map(([Icon, t, d]) => {
          const I = Icon as typeof MailCheck;
          return (
            <div key={t as string} className="card p-5 flex gap-4 items-start">
              <span className="shrink-0 rounded-xl p-2.5 bg-brass/15 text-brass"><I size={20} /></span>
              <div><div className="font-semibold">{t as string}</div><p className="text-sm text-muted mt-0.5">{d as string}</p></div>
            </div>
          );
        })}
      </section>

      <UploadCard />
      <section>
        <div className="flex items-center gap-3 mb-3"><h2 className="font-serif text-2xl text-primary">Events</h2><div className="brass-rule flex-1" /></div>
        {evs.length === 0 ? (
          <div className="card overflow-hidden grid sm:grid-cols-[200px_1fr]">
            <div className="relative h-40 sm:h-auto overflow-hidden"><Image src="/images/offsite.jpg" alt="" fill sizes="200px" className="object-cover blur-[4px] scale-110" /><div className="absolute inset-0 bg-[#10261c]/40" /></div>
            <div className="p-8">
              <h3 className="font-serif text-2xl text-primary">Start your first event</h3>
              <p className="text-muted mt-1">Upload a guest list above. Nothing is emailed until you review it and press Start.</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            {evs.map((e) => {
              const left = minutesLeft(e.windowClosesAt);
              const open = e.status === "collecting" || e.status === "sending_invites";
              const pct = e.guestCount ? Math.round((e.replied / e.guestCount) * 100) : 0;
              return (
                <Link key={e.id} href={`/events/${e.id}`} className="card lift p-5 hover:border-brass grid grid-cols-[1fr_auto] gap-4 items-center">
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
                  <SeatRing seats={e.seats} capacity={e.venueCapacity} label={e.status === "closed" ? "seats (final)" : "seats (projected)"} />
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function SeatRing({ seats, capacity, label }: { seats: number; capacity: number; label: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const pct = capacity ? Math.min(1, seats / capacity) : 0;
  return (
    <div className="flex items-center gap-3">
      <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`${seats} of ${capacity} ${label}`}>
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--brass)" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} transform="rotate(-90 32 32)" />
        <text x="32" y="36" textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--ink)">{seats}/{capacity}</text>
      </svg>
      <div className="text-xs text-muted hidden sm:block w-16">{label}</div>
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
