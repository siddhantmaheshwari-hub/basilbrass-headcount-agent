import { getDb } from "@/db";
import { insights } from "@/lib/queries";
import { fmtTime, inr } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function Insights() {
  const s = await insights(getDb());
  const tiles: [string, string][] = [
    ["Events run", String(s.eventsRun)],
    ["Average reply rate", s.avgReplyRate == null ? "—" : `${Math.round(s.avgReplyRate * 100)}%`],
    ["Total AI cost", inr(s.aiCostInr)],
    ["Est. losses avoided", inr(s.lossesAvoidedInr)],
    ["Headcount accuracy", s.turnoutChecked ? `${s.accurate}/${s.turnoutChecked} within 5%` : "No turnout entered yet"],
  ];
  return (
    <div className="space-y-6">
      <h1 className="font-serif text-3xl text-primary">Owner insights</h1>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {tiles.map(([l, v]) => <div key={l} className="card p-4"><div className="text-xs text-muted">{l}</div><div className="text-xl font-semibold mt-1">{v}</div></div>)}
      </div>
      <p className="text-sm text-muted">Losses avoided assumes the baseline: 1 in 3 events wrong at ~₹50,000 each (≈ ₹16,667 per event), for {s.closed} closed event(s). Kill criterion: if 2 of the first 10 events are off by more than 5% (enter actual turnout on each report) or any capacity breach, pause automation and review every reply manually.</p>
      <section className="card p-5">
        <h2 className="font-semibold mb-2">Emails we couldn&apos;t match to a guest</h2>
        {s.unmatched.length === 0 ? <p className="text-sm text-muted">None.</p> : (
          <ul className="text-sm divide-y divide-line">{s.unmatched.map((u) => <li key={u.id} className="py-2"><span className="text-muted">{fmtTime(u.createdAt)} · {u.fromAddr}</span> — {u.subject} <span className="pill bg-line text-muted ml-1">{u.reason.replace(/_/g, " ")}</span><div className="text-muted text-xs">{u.snippet}</div></li>)}</ul>
        )}
      </section>
      <section className="card p-5">
        <h2 className="font-semibold mb-2">Rejected uploads</h2>
        {s.rejected.length === 0 ? <p className="text-sm text-muted">None.</p> : (
          <ul className="text-sm divide-y divide-line">{s.rejected.map((u) => <li key={u.id} className="py-2"><a className="underline" href={`/uploads/${u.id}`}>{u.filename}</a> — {u.errors.length} problem(s){u.hostNotified ? " · host emailed" : ""}</li>)}</ul>
        )}
      </section>
    </div>
  );
}
