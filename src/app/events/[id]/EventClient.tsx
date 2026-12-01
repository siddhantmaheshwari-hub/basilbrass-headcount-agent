"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Play, RefreshCw, Lock, Download, FileText, Loader2, Crown, AlertTriangle, FlaskConical, Send } from "lucide-react";
import type { EventView } from "@/lib/queries";
import { GUEST_STATUS, STATUS_LABEL, fmtTime, inr, minutesLeft, toneClass } from "@/lib/ui";
import { EvalButton } from "@/components/client";
import { ConfirmDialog, HoverCard } from "@/components/ui";

type Toast = { msg: string; tone: "ok" | "danger" } | null;

export default function EventClient({ initial }: { initial: EventView }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [showTest, setShowTest] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const [, force] = useState(0);
  const e = v.event;
  const open = ["sending_invites", "collecting", "closing"].includes(e.status);

  const refresh = useCallback(async () => {
    const r = await fetch(`/api/events/${e.id}`, { cache: "no-store" });
    if (r.ok) setV(await r.json());
  }, [e.id]);

  const say = (msg: string, tone: "ok" | "danger" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  };

  async function act(name: string, body: object, okMsg: string) {
    setBusy(name);
    try {
      const r = await fetch(`/api/events/${e.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Failed");
      say(okMsg);
      await refresh();
      return j;
    } catch (err) {
      say((err as Error).message, "danger");
    } finally {
      setBusy(null);
    }
  }

  async function runAgent(silent = false) {
    if (!silent) setBusy("tick");
    try {
      const r = await fetch("/api/tick", { method: "POST" });
      const j = await r.json();
      if (!silent) say(j.ran === false && j.reason ? `Agent: ${j.reason}` : "Agent ran — up to date");
    } catch {
      if (!silent) say("Could not reach the agent", "danger");
    }
    await refresh();
    if (!silent) setBusy(null);
  }

  // Live: refresh view every 15s, run the agent every 30s while RSVPs are open.
  useEffect(() => {
    if (!open) return;
    const a = setInterval(refresh, 15_000);
    const b = setInterval(() => runAgent(true), 30_000);
    const c = setInterval(() => force((x) => x + 1), 20_000);
    return () => { clearInterval(a); clearInterval(b); clearInterval(c); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, refresh]);

  const byId = useMemo(() => new Map(v.projection.results.map((r) => [r.id, r])), [v]);
  const counts = useMemo(() => {
    const gs = v.guests;
    return {
      attendingSeats: v.projection.total,
      declined: gs.filter((g) => ["declined", "opted_out", "unclear_final"].includes(g.status)).length,
      awaiting: gs.filter((g) => ["pending_invite", "invited", "reminded_1", "reminded_2"].includes(g.status)).length,
      clarifying: gs.filter((g) => g.status === "clarification_sent").length,
      waitlist: v.projection.results.filter((r) => r.finalStatus === "WAITLISTED").length,
      vipNoReply: gs.filter((g) => g.vip && ["pending_invite", "invited", "reminded_1", "reminded_2"].includes(g.status)).length,
      undeliverable: gs.filter((g) => g.undeliverable).length,
    };
  }, [v]);

  const shown = v.guests.filter((g) => {
    if (q && !`${g.guestCode} ${g.name} ${g.email}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === "all") return true;
    if (filter === "vip") return g.vip;
    if (filter === "attending") return g.status === "attending";
    if (filter === "awaiting") return ["pending_invite", "invited", "reminded_1", "reminded_2"].includes(g.status);
    if (filter === "attention") return g.status === "clarification_sent" || g.needsReview || g.undeliverable;
    return true;
  });

  const left = minutesLeft(e.windowClosesAt);

  // ------------- Review screen (before Start) -------------
  if (e.status === "validated") {
    const vips = v.guests.filter((g) => g.vip).length;
    const now = Date.now();
    const closeAt = new Date(now + e.rsvpWindowMinutes * 60000);
    const reminders = [1, 2].map((n) => n * e.reminderGapMinutes).filter((m) => m < e.rsvpWindowMinutes);
    return (
      <div className="space-y-6">
        <Header v={v} />
        <div className="card p-6 grid sm:grid-cols-4 gap-4">
          <Stat label="Guests" value={v.guests.length} />
          <Stat label="VIPs" value={vips} />
          <Stat label="Venue capacity" value={e.venueCapacity} />
          <Stat label="Host" value={<span className="text-base break-all">{e.hostEmail}</span>} />
        </div>
        <div className="card p-6">
          <h2 className="font-semibold mb-2">What will happen when you press Start</h2>
          <p className="text-muted">
            Invitations now · {reminders.length ? `Reminders to non-repliers at ${reminders.map((m) => `+${m}`).join(" & ")} min` : "No reminders (window too short)"} · Closes at about <b className="text-ink">{fmtTime(closeAt)}</b> (+{e.rsvpWindowMinutes} min)
          </p>
          <p className="text-muted text-sm mt-2">At close, you (the host) get the Final headcount email, plus a separate ESCALATION email for each VIP who didn&apos;t reply. Nobody else — the caterer is never contacted.</p>
          {e.warnings.length > 0 && (
            <ul className="mt-3 text-sm text-warn list-disc pl-5">{e.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
          )}
        </div>
        <GuestTable guests={v.guests} byId={byId} replies={v.replies} />
        <div className="sticky bottom-4 flex justify-end">
          <button className="btn btn-primary text-base px-6 py-3 shadow-lg" disabled={!!busy} onClick={() => setConfirmStart(true)}>
            {busy === "start" ? <Loader2 size={18} className="animate-spin" /> : <Play size={18} />} Start RSVPs ({v.guests.length} invitations)
          </button>
        </div>
        <ConfirmDialog open={confirmStart} title={`Send ${v.guests.length} invitations now?`} confirmLabel="Start RSVPs" body={<>Every guest on the list gets an invitation email right away. The RSVP window closes in {e.rsvpWindowMinutes} minutes.</>} onCancel={() => setConfirmStart(false)} onConfirm={() => { setConfirmStart(false); act("start", { action: "start" }, "RSVPs started — invitations are going out"); }} />
        <ToastView t={toast} />
      </div>
    );
  }

  // ------------- Live dashboard -------------
  return (
    <div className="space-y-6">
      <Header v={v} extra={open && left !== null ? (left > 0 ? `Closes in ${left} min (${fmtTime(e.windowClosesAt)})` : "Closing now…") : e.closedAt ? `Closed at ${fmtTime(e.closedAt)}` : undefined} />

      {v.inbox.state === "auth_failed" && <Banner>Email inbox not connected — guest replies can&apos;t be read. Check GMAIL_USER / GMAIL_APP_PASSWORD.</Banner>}
      {v.emails.some((m) => ["final", "escalation"].includes(m.type) && m.status === "failed") && <Banner>An email to the host failed to send. It is retried automatically every minute.</Banner>}
      {e.aiPaused && <Banner>Safety cap reached: automatic reply reading is paused for this event. Remaining replies are flagged for a manual check.</Banner>}

      <div className="flex flex-wrap gap-2">
        {open && (
          <>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => runAgent()}>{busy === "tick" ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Run agent now</button>
            <button className="btn btn-danger" disabled={!!busy} onClick={() => setConfirmClose(true)}>
              <Lock size={16} /> Close RSVPs now
            </button>
          </>
        )}
        <a className="btn btn-ghost" href={`/api/events/${e.id}/report?format=csv`}><Download size={16} /> CSV</a>
        <a className="btn btn-ghost" href={`/api/events/${e.id}/report?format=xlsx`}><Download size={16} /> XLSX</a>
        <Link className="btn btn-primary" href={`/events/${e.id}/report`}><FileText size={16} /> {e.status === "closed" ? "Final report" : "Projected report"}</Link>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Kpi label="Attending (seats)" value={`${counts.attendingSeats} / ${e.venueCapacity}`} tone="ok" />
        <Kpi label="Declined" value={counts.declined} />
        <Kpi label="Awaiting reply" value={counts.awaiting} />
        <Kpi label="Needs clarification" value={counts.clarifying} tone={counts.clarifying ? "warn" : undefined} />
        <Kpi label="Waitlist (projected)" value={counts.waitlist} tone={counts.waitlist ? "warn" : undefined} />
        <Kpi label="VIPs not replied" value={counts.vipNoReply} tone={counts.vipNoReply ? "danger" : undefined} />
      </div>

      <SeatBar v={v} />

      <div className="grid lg:grid-cols-[1fr_320px] gap-6">
        <div className="space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-center">
            {[["all", "All"], ["attending", "Attending"], ["awaiting", "Awaiting"], ["attention", "Needs attention"], ["vip", "VIPs"]].map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)} className={`pill ${filter === k ? "bg-primary text-primary-ink" : "bg-line text-muted"}`}>{l}</button>
            ))}
            <input className="input !w-48 ml-auto !py-1.5" placeholder="Search guests" value={q} onChange={(x) => setQ(x.target.value)} />
          </div>
          <GuestTable guests={shown} byId={byId} replies={v.replies} />
          {counts.undeliverable > 0 && <p className="text-sm text-danger">{counts.undeliverable} address(es) could not be delivered to — they count as NO_REPLY and are listed in the host notes.</p>}

          <div className="card p-5">
            <button className="flex items-center gap-2 font-semibold" onClick={() => setShowTest((s) => !s)}>
              <FlaskConical size={16} className="text-brass" /> Testing tools {showTest ? "▾" : "▸"}
            </button>
            {showTest && <TestConsole v={v} onDone={async (m) => { say(m); await refresh(); }} onErr={(m) => say(m, "danger")} />}
          </div>
        </div>

        <aside className="space-y-4">
          <div className="card p-5">
            <h3 className="font-semibold mb-2">{e.status === "closed" ? "Final headcount" : "Projected final headcount"}</h3>
            <pre className="text-xs whitespace-pre-wrap font-mono max-h-72 overflow-auto">{e.status === "closed" ? e.finalReport : v.projection.report}</pre>
          </div>
          <div className="card p-5 text-sm space-y-1">
            <h3 className="font-semibold mb-1">Cost & safety</h3>
            <p>AI reading cost: <b>{inr(v.aiCost.inr)}</b> ({v.aiCost.calls} reads)</p>
            <p>Emails sent: <b>{v.emails.filter((m) => m.status === "sent").length}</b> · failed/bounced: {v.emails.filter((m) => m.status !== "sent").length}</p>
            <p className="text-muted">Guest inbox: {v.inbox.state === "ok" ? `checked ${fmtTime(v.inbox.detail)}` : v.inbox.state === "not_configured" ? "not connected (email keys missing)" : v.inbox.state === "auth_failed" ? "sign-in failed" : v.inbox.state === "error" ? "temporarily unreachable — retrying" : "not checked yet"}</p>
          </div>
          <div className="card p-5">
            <h3 className="font-semibold mb-2">Activity</h3>
            <ol className="space-y-2 text-sm max-h-[480px] overflow-auto">
              {v.activity.map((a) => (
                <li key={a.id} className="flex gap-2"><span className="text-muted shrink-0 w-16">{fmtTime(a.createdAt)}</span><span>{a.message}</span></li>
              ))}
              {v.activity.length === 0 && <li className="text-muted">Nothing yet.</li>}
            </ol>
          </div>
        </aside>
      </div>
      <ConfirmDialog open={confirmClose} danger title="Close RSVPs now?" confirmLabel="Close and send final headcount" body={<>Waitlist emails, VIP escalations and the Final headcount will be sent to the host immediately. Replies after this are logged but not counted. This cannot be undone.</>} onCancel={() => setConfirmClose(false)} onConfirm={() => { setConfirmClose(false); act("close", { action: "close" }, "RSVPs closed — final headcount sent"); }} />
      <ToastView t={toast} />
    </div>
  );
}

function Header({ v, extra }: { v: EventView; extra?: string }) {
  const e = v.event;
  return (
    <div>
      <Link href="/" className="text-sm text-muted">← All events</Link>
      <div className="flex flex-wrap items-center gap-3 mt-1">
        <span className="font-mono text-brass">[{e.eventCode}]</span>
        <h1 className="font-serif text-3xl text-primary">{e.name}</h1>
        <span className={`pill ${toneClass(e.status === "closed" ? "muted" : "ok")}`}>{STATUS_LABEL[e.status] ?? e.status}</span>
        {extra && <span className="text-muted text-sm">{extra}</span>}
      </div>
    </div>
  );
}

function GuestTable({ guests, byId, replies }: { guests: EventView["guests"]; byId: Map<number, EventView["projection"]["results"][number]>; replies: EventView["replies"] }) {
  if (!guests.length) return <div className="card p-8 text-center text-muted">No guests match.</div>;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-muted border-b border-line">
          <tr>{["ID", "Guest", "Status", "Party", "Dietary", "Last reply", "Emails"].map((h) => <th key={h} className="p-3 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>
          {guests.map((g) => {
            const st = GUEST_STATUS[g.status] ?? { label: g.status, tone: "muted" };
            const r = byId.get(g.id);
            const full = replies.find((x) => x.guestId === g.id);
            return (
              <tr key={g.id} className="border-b border-line last:border-0 align-top">
                <td className="p-3 font-mono">{g.guestCode}</td>
                <td className="p-3">
                  <div className="flex items-center gap-1 font-medium">{g.name}{g.vip && <span className="pill bg-brass/20 text-brass"><Crown size={11} className="mr-1" />VIP</span>}</div>
                  <div className="text-xs text-muted">{g.email}</div>
                </td>
                <td className="p-3">
                  <span className={`pill ${toneClass(st.tone)}`}>{st.label}</span>
                  {g.undeliverable && <span className="pill bg-danger/15 text-danger ml-1">Undeliverable</span>}
                  {g.needsReview && <span className="pill bg-warn/15 text-warn ml-1" title="Low confidence or unclear follow-up — check the reply"><AlertTriangle size={11} /></span>}
                  {r && (r.finalStatus === "WAITLISTED") && <span className="pill bg-warn/15 text-warn ml-1">Waitlist</span>}
                </td>
                <td className="p-3">{g.status === "attending" ? 1 + g.plusOnes : "—"}</td>
                <td className="p-3">{g.dietary.map((d) => <span key={d.category} className="pill bg-line text-ink mr-1 mb-1">{d.category}{d.count > 1 ? ` ×${d.count}` : ""}</span>)}</td>
                <td className="p-3 max-w-[260px]">
                  {g.lastReplyExcerpt ? (
                    <HoverCard trigger={<span className="line-clamp-2 cursor-help">&ldquo;{g.lastReplyExcerpt}&rdquo;</span>}>
                      <span className="block text-xs text-muted mb-1">Full reply{full?.source === "test" ? " (test console)" : ""}</span>
                      <span className="block whitespace-pre-wrap">{full?.text ?? g.lastReplyExcerpt}</span>
                      <span className="block text-xs text-muted mt-3">What we read from it</span>
                      <span className="block">{GUEST_STATUS[g.status]?.label ?? g.status}{g.status === "attending" ? `, party of ${1 + g.plusOnes}` : ""}</span>
                      {g.aiEvidence && <span className="block text-xs mt-1">Evidence: &ldquo;{g.aiEvidence}&rdquo;</span>}
                      {g.aiConfidence != null && <span className="block text-xs text-muted mt-1">Confidence {Math.round(g.aiConfidence * 100)}%</span>}
                    </HoverCard>
                  ) : <span className="text-muted">—</span>}
                </td>
                <td className="p-3 text-center">{g.emailsSent}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TestConsole({ v, onDone, onErr }: { v: EventView; onDone: (m: string) => void; onErr: (m: string) => void }) {
  const [gid, setGid] = useState<number>(v.guests[0]?.id ?? 0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const samples = ["Yes, coming with my wife. Both vegetarian.", "Sorry, travelling that week", "maybe, let me check", "Me + 2 kids, I'm Jain", "pls remove me from this list"];
  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm text-muted">Type a reply as if a guest sent it. It goes through exactly the same reading and rules as a real email (marked &ldquo;test&rdquo; in the logs), so clarification and waitlist emails are really sent.</p>
      <div className="flex flex-wrap gap-2">
        <select className="input !w-auto" value={gid} onChange={(x) => setGid(Number(x.target.value))}>
          {v.guests.map((g) => <option key={g.id} value={g.id}>{g.guestCode} · {g.name}</option>)}
        </select>
        <input className="input flex-1 min-w-[220px]" value={text} onChange={(x) => setText(x.target.value)} placeholder="e.g. Yes, coming with my husband, he is vegan" />
        <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={async () => {
          setBusy(true);
          const r = await fetch(`/api/events/${v.event.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "test_reply", guestId: gid, text }) });
          const j = await r.json();
          setBusy(false);
          if (!r.ok) return onErr(j.error ?? "Failed");
          setText("");
          onDone(`Processed: ${j.outcome.kind}${j.outcome.plusOnes ? ` (+${j.outcome.plusOnes})` : ""}${j.outcome.reason ? ` — ${j.outcome.reason}` : ""}`);
        }}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Submit reply</button>
      </div>
      <div className="flex flex-wrap gap-2">{samples.map((s) => <button key={s} className="pill bg-line text-muted hover:text-ink" onClick={() => setText(s)}>{s}</button>)}</div>
      <div className="pt-2 border-t border-line"><EvalButton /></div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><div className="text-xs text-muted uppercase tracking-wide">{label}</div><div className="text-2xl font-semibold mt-1">{value}</div></div>;
}
/** One bar for the whole room: VIP seats, other seats, empty seats — plus who is waitlisted. Same allocation as the final email. */
function SeatBar({ v }: { v: EventView }) {
  const cap = v.event.venueCapacity;
  const vipIds = new Set(v.guests.filter((g) => g.vip).map((g) => g.id));
  let vip = 0, other = 0, waitParties = 0;
  for (const r of v.projection.results) {
    if (r.finalStatus === "ATTENDING") { if (vipIds.has(r.id)) vip += r.seats; else other += r.seats; }
    if (r.finalStatus === "WAITLISTED") waitParties++;
  }
  const empty = Math.max(0, cap - vip - other);
  const pct = (n: number) => `${cap ? (n / cap) * 100 : 0}%`;
  const diet = (v.projection.dietary ?? []).filter((d) => d.count > 0);
  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="font-semibold">The room</h3>
        <span className="text-sm text-muted">{vip + other} of {cap} seats filled{waitParties ? ` · ${waitParties} on waitlist` : ""}</span>
      </div>
      <div className="flex h-4 rounded-full overflow-hidden bg-line" role="img" aria-label={`${vip} VIP seats, ${other} other seats, ${empty} empty`}>
        <div className="bg-brass" style={{ width: pct(vip) }} />
        <div className="bg-primary" style={{ width: pct(other) }} />
      </div>
      <div className="flex flex-wrap gap-4 mt-3 text-xs text-muted">
        <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-brass" /> VIPs seated · {vip}</span>
        <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-primary" /> Others seated · {other}</span>
        <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-line border border-muted/40" /> Empty · {empty}</span>
      </div>
      {diet.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-4">
          {diet.map((d) => <span key={d.label} className="pill bg-ok/10 text-ok">{d.label} · {d.count}</span>)}
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  const color = tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : "";
  return <div className="card p-4"><div className="text-xs text-muted">{label}</div><div className={`text-2xl font-semibold mt-1 ${color}`}>{value}</div></div>;
}
function Banner({ children }: { children: React.ReactNode }) {
  return <div className="card p-4 border-danger text-danger flex gap-2 items-center"><AlertTriangle size={18} />{children}</div>;
}
function ToastView({ t }: { t: Toast }) {
  if (!t) return null;
  return <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl px-4 py-3 shadow-lg text-sm ${t.tone === "ok" ? "bg-primary text-primary-ink" : "bg-danger text-white"}`}>{t.msg}</div>;
}
