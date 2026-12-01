import type { DietaryItem } from "@/db/schema";
import type { AllocResult } from "./allocation";

export const DIETARY_CATEGORIES = [
  "vegetarian",
  "vegan",
  "jain",
  "eggetarian",
  "gluten-free",
  "dairy-free",
  "nut allergy",
  "shellfish allergy",
  "halal",
  "kosher",
  "diabetic",
] as const;

/** "gluten-free" -> "Gluten-free", "other(no onion)" -> "Other (no onion)" */
export function dietaryLabel(category: string): string {
  const c = category.trim().toLowerCase();
  const m = c.match(/^other\s*\(?\s*(.*?)\s*\)?$/);
  if (m && c.startsWith("other")) return m[1] ? `Other (${m[1]})` : "Other";
  return c.charAt(0).toUpperCase() + c.slice(1);
}

/** Sum dietary counts for seated (ATTENDING) parties only. Order: standard categories, then others alphabetically. */
export function aggregateDietary(
  results: AllocResult[],
  dietaryById: Map<number, DietaryItem[]>,
): { label: string; count: number }[] {
  const totals = new Map<string, number>();
  for (const r of results) {
    if (r.finalStatus !== "ATTENDING") continue;
    for (const d of dietaryById.get(r.id) ?? []) {
      const label = dietaryLabel(d.category);
      const n = Math.max(1, Math.min(Math.round(d.count || 1), r.seats));
      totals.set(label, (totals.get(label) ?? 0) + n);
    }
  }
  const order = DIETARY_CATEGORIES.map(dietaryLabel);
  return [...totals.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => {
      const ia = order.indexOf(a.label), ib = order.indexOf(b.label);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.label.localeCompare(b.label);
    });
}

export type ReportInput = {
  results: AllocResult[]; // already in guest_id order
  capacity: number;
  dietary: { label: string; count: number }[];
  notes?: string[];
};

/** The exact plain-text body of the "[EV] Final headcount" email. */
export function formatFinalReport({ results, capacity, dietary, notes }: ReportInput): string {
  const lines = results.map((r) => `${r.guestCode} | ${r.finalStatus} | ${r.seats}`);
  const total = results.reduce((s, r) => s + r.seats, 0);
  const out = [...lines, "", `Total headcount (including plus-ones): ${total} / capacity ${capacity}`, "", "Dietary requirements:"];
  if (dietary.length === 0) out.push("None reported");
  else for (const d of dietary) out.push(`${d.label}: ${d.count}`);
  if (notes && notes.length) {
    out.push("", "Notes for host:");
    for (const n of notes) out.push(`- ${n}`);
  }
  return out.join("\n") + "\n";
}
