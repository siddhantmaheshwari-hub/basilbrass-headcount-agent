import ExcelJS from "exceljs";

export type RawSheet = { name: string; headers: string[]; rows: { rowNumber: number; values: Record<string, string> }[] };
export type RawWorkbook = { sheets: RawSheet[] };

/** Normalise any ExcelJS cell value to a trimmed string. */
export function cellToString(v: ExcelJS.CellValue | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if ("text" in o && typeof o.text === "string") return o.text.trim(); // hyperlink
    if ("richText" in o && Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((r) => r.text).join("").trim();
    if ("result" in o) return cellToString(o.result as ExcelJS.CellValue); // formula
    if ("error" in o) return "";
  }
  return String(v).trim();
}

export function normHeader(h: string) {
  return h.trim().toLowerCase().replace(/\s+/g, "_");
}

/** Read an xlsx buffer into plain rows keyed by normalised header. Empty rows are dropped. */
export async function readWorkbook(buf: ArrayBuffer | Buffer): Promise<RawWorkbook> {
  const wb = new ExcelJS.Workbook();
  // exceljs typing expects Buffer
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const sheets: RawSheet[] = [];
  wb.eachSheet((ws) => {
    let headerRowNumber = 0;
    let headers: string[] = [];
    const rows: RawSheet["rows"] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map(cellToString);
      if (!headerRowNumber) {
        if (vals.every((x) => !x)) return;
        headerRowNumber = rowNumber;
        headers = vals.map(normHeader);
        return;
      }
      if (vals.every((x) => !x)) return;
      const rec: Record<string, string> = {};
      headers.forEach((h, i) => { if (h && !(h in rec)) rec[h] = vals[i] ?? ""; });
      rows.push({ rowNumber, values: rec });
    });
    sheets.push({ name: ws.name, headers, rows });
  });
  return { sheets };
}
