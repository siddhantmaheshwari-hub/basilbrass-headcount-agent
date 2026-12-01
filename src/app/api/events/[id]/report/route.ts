import ExcelJS from "exceljs";
import { prodDeps } from "@/lib/agent/deps";
import { getEventView } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Download the final (or projected, if not closed yet) report as CSV or XLSX. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const v = await getEventView(prodDeps().db, Number(id));
  if (!v) return new Response("Not found", { status: 404 });
  const format = new URL(req.url).searchParams.get("format") ?? "csv";
  const closed = v.event.status === "closed";
  const rows = v.guests.map((g) => {
    const r = v.projection.results.find((x) => x.id === g.id)!;
    return {
      guest_id: g.guestCode,
      name: g.name,
      email: g.email,
      vip: g.vip ? "Yes" : "No",
      status: closed ? g.finalStatus : r.finalStatus,
      seats: closed ? g.seats : r.seats,
      dietary: g.dietary.map((d) => `${d.category} x${d.count}`).join("; "),
      last_reply: g.lastReplyExcerpt ?? "",
    };
  });
  const base = `${v.event.eventCode}-${closed ? "final" : "projected"}-headcount`;
  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Headcount");
    ws.columns = Object.keys(rows[0] ?? { guest_id: "" }).map((k) => ({ header: k, key: k, width: k === "last_reply" ? 50 : 16 }));
    rows.forEach((r) => ws.addRow(r));
    const s = wb.addWorksheet("Report");
    (closed ? v.event.finalReport! : v.projection.report).split("\n").forEach((l) => s.addRow([l]));
    const buf = await wb.xlsx.writeBuffer();
    return new Response(buf as ArrayBuffer, {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${base}.xlsx"` },
    });
  }
  const esc = (x: unknown) => `"${String(x ?? "").replace(/"/g, '""')}"`;
  const csv = [Object.keys(rows[0] ?? {}).join(","), ...rows.map((r) => Object.values(r).map(esc).join(","))].join("\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${base}.csv"` } });
}
