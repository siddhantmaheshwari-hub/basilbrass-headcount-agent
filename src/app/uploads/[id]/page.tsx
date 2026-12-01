import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { uploads } from "@/db/schema";
import { UploadCard } from "@/components/client";

export const dynamic = "force-dynamic";

export default async function UploadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const up = (await getDb().select().from(uploads).where(eq(uploads.id, Number(id))))[0];
  if (!up) notFound();
  const bySheet = new Map<string, typeof up.errors>();
  for (const e of up.errors) bySheet.set(e.sheet || "File", [...(bySheet.get(e.sheet || "File") ?? []), e]);
  return (
    <div className="space-y-6">
      <div className="card p-6 border-danger">
        <h1 className="text-2xl font-semibold text-danger">This file can&apos;t be used yet — {up.errors.length} problem{up.errors.length === 1 ? "" : "s"} found</h1>
        <p className="text-muted mt-1">
          &ldquo;{up.filename}&rdquo; · <b>No emails were sent to any guest.</b>{" "}
          {up.hostEmail ? (up.hostNotified ? `The host (${up.hostEmail}) has been emailed this list.` : `We are emailing the host (${up.hostEmail}) this list.`) : "No valid host email in the file, so nobody was emailed."}
        </p>
        {up.eventId && <Link className="underline" href={`/events/${up.eventId}`}>Go to event</Link>}
      </div>
      {[...bySheet.entries()].map(([sheet, errs]) => (
        <section key={sheet} className="card p-6">
          <h2 className="font-semibold mb-3">Sheet &ldquo;{sheet}&rdquo;</h2>
          <ul className="space-y-2">
            {errs.map((e, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="pill bg-danger/15 text-danger shrink-0">{e.row ? `Row ${e.row}` : "Sheet"}{e.column ? ` · ${e.column}` : ""}</span>
                <span>{e.message}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {up.warnings.length > 0 && (
        <section className="card p-6">
          <h2 className="font-semibold mb-2 text-warn">Also worth checking</h2>
          <ul className="list-disc pl-5 text-sm space-y-1">{up.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </section>
      )}
      <p className="text-muted">Fix the file and upload it again:</p>
      <UploadCard />
    </div>
  );
}
