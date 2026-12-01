import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getEventView } from "@/lib/queries";
import { CopyButton, TurnoutForm } from "@/components/client";
import { fmtTime } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getEventView(getDb(), Number(id));
  if (!v) notFound();
  const e = v.event;
  const closed = e.status === "closed";
  const text = closed ? e.finalReport! : v.projection.report;
  const subject = `[${e.eventCode}] Final headcount`;
  const max = Math.max(1, ...v.projection.dietary.map((d) => d.count));
  return (
    <div className="space-y-6 max-w-3xl">
      <Link href={`/events/${e.id}`} className="text-sm text-muted">← Back to event</Link>
      {!closed && <div className="card p-4 border-warn text-warn text-sm">RSVPs are still open — this is a live projection, not the final email.</div>}
      <div className="card overflow-hidden">
        <div className="p-5 border-b border-line flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <div className="text-xs text-muted">To: {e.hostEmail}{closed ? ` · sent ${fmtTime(e.closedAt)}` : ""}</div>
            <div className="font-semibold">{subject}</div>
          </div>
          <CopyButton text={text} />
        </div>
        <pre className="p-5 text-sm font-mono whitespace-pre-wrap">{text}</pre>
      </div>
      <div className="card p-5">
        <h2 className="font-semibold mb-3">Dietary requirements (seated guests)</h2>
        {v.projection.dietary.length === 0 ? <p className="text-muted text-sm">None reported.</p> : (
          <div className="space-y-2">
            {v.projection.dietary.map((d) => (
              <div key={d.label} className="grid grid-cols-[140px_1fr_40px] items-center gap-3 text-sm">
                <span>{d.label}</span>
                <div className="h-3 rounded bg-line"><div className="h-3 rounded bg-brass" style={{ width: `${(d.count / max) * 100}%` }} /></div>
                <span className="text-right font-semibold">{d.count}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {closed && <div className="card p-5"><TurnoutForm eventId={e.id} initial={e.actualTurnout} total={e.finalTotal} /></div>}
    </div>
  );
}
