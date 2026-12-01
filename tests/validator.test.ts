import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { readWorkbook } from "@/lib/excel";
import { validateWorkbook, parseYesNo, parseWholeNumber } from "@/lib/validate";

const dir = process.env.TEST_FILES_DIR ?? path.resolve(__dirname, "../test_files");
// Official test files ship with YOURINBOX placeholders (which are rejected); tests swap in a real-looking name first.
const load = async (f: string) => {
  const wb = await readWorkbook(fs.readFileSync(path.join(dir, f)));
  for (const s of wb.sheets) for (const r of s.rows) for (const k of Object.keys(r.values)) r.values[k] = r.values[k].replace(/YOURINBOX/g, "tester");
  return validateWorkbook(wb);
};

async function build(sheets: Record<string, unknown[][]>) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    rows.forEach((r) => ws.addRow(r));
  }
  return validateWorkbook(await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer())));
}
const EVENT_H = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];
const GUEST_H = ["guest_id", "name", "email", "vip"];

describe("official test files", () => {
  it("01 valid demo event is accepted", async () => {
    const v = await load("01_valid_demo_event.xlsx");
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.guests).toHaveLength(12);
    expect(v.guests.filter((g) => g.vip).map((g) => g.guestCode)).toEqual(["G001", "G004", "G007"]);
    expect(v.event).toMatchObject({ eventCode: "EV-DEMO", venueCapacity: 10, reminderGapMinutes: 3, rsvpWindowMinutes: 12 });
  });
  it("02 missing Event sheet is rejected", async () => {
    const v = await load("02_invalid_missing_event_sheet.xlsx");
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.sheet === "Event" && /missing/.test(e.message))).toBe(true);
    expect(v.notifiableHostEmail).toBeNull();
  });
  it("03 empty guest list is rejected, host can be told", async () => {
    const v = await load("03_invalid_empty_guest_list.xlsx");
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => /guest list is empty/.test(e.message))).toBe(true);
    expect(v.notifiableHostEmail).toBe("tester+host@gmail.com");
  });
  it("04 guest with missing and invalid email: every error listed", async () => {
    const v = await load("04_invalid_guest_missing_email.xlsx");
    expect(v.ok).toBe(false);
    expect(v.errors).toHaveLength(2);
    expect(v.errors[0]).toMatchObject({ sheet: "Guests", row: 4, column: "email" });
    expect(v.errors[0].message).toBe("Row 4 (G003) has no email — add one or remove the guest.");
    expect(v.errors[1]).toMatchObject({ row: 7, column: "email" });
  });
  it("05 no host email is rejected", async () => {
    const v = await load("05_invalid_no_host_email.xlsx");
    expect(v.ok).toBe(false);
    expect(v.errors).toHaveLength(1);
    expect(v.errors[0]).toMatchObject({ sheet: "Event", column: "host_email" });
    expect(v.notifiableHostEmail).toBeNull();
  });
  it("06 duplicate IDs and bad numbers: all problems at once", async () => {
    const v = await load("06_invalid_duplicate_ids_bad_numbers.xlsx");
    expect(v.ok).toBe(false);
    const cols = v.errors.map((e) => e.column).sort();
    expect(cols).toEqual(["guest_id", "reminder_gap_minutes", "rsvp_window_minutes", "venue_capacity"]);
    expect(v.errors.find((e) => e.column === "guest_id")!.message).toMatch(/already used on row 2/);
    expect(v.notifiableHostEmail).toBe("tester+host@gmail.com");
  });
  it("official template itself is valid", async () => {
    const v = validateWorkbook(await readWorkbook(fs.readFileSync(path.resolve(__dirname, "../docs/BasilBrass_Input_Template.xlsx"))));
    expect(v.ok).toBe(true);
    expect(v.event.eventCode).toBe("EV-01");
  });
});

describe("placeholder guard", () => {
  it("rejects untouched YOURINBOX addresses and never offers the host for email", async () => {
    const v = validateWorkbook(await readWorkbook(fs.readFileSync(path.join(dir, "01_valid_demo_event.xlsx"))));
    expect(v.ok).toBe(false);
    expect(v.errors.filter((e) => /YOURINBOX/.test(e.message))).toHaveLength(13);
    expect(v.notifiableHostEmail).toBeNull();
  });
});

describe("tolerance", () => {
  it("accepts case/space differences, Y/TRUE, numbers as text, extra columns, trailing empty rows", async () => {
    const v = await build({
      " guests ": [["Guest_ID ", " Name", "EMAIL", "VIP", "Notes"], ["G1", "A", " A@X.com ", "y", "x"], ["G2", "B", "b@x.com", "TRUE", ""], ["G3", "C", "c@x.com", "no"], [], [null, null]],
      EVENT: [[...EVENT_H.map((h) => h.toUpperCase()), "caterer"], ["EV-07", "Dinner", "60", "Host@X.com", " 15 ", "45.0", "ignored"]],
    });
    expect(v.errors).toEqual([]);
    expect(v.guests.map((g) => [g.guestCode, g.email, g.vip])).toEqual([["G1", "a@x.com", true], ["G2", "b@x.com", true], ["G3", "c@x.com", false]]);
    expect(v.event).toMatchObject({ eventCode: "EV-07", venueCapacity: 60, reminderGapMinutes: 15, rsvpWindowMinutes: 45, hostEmail: "host@x.com" });
  });
  it("rejects bad vip, duplicate email, missing headers, two event rows", async () => {
    const v = await build({
      Guests: [GUEST_H, ["G1", "A", "a@x.com", "maybe"], ["G2", "B", "A@x.com", "No"]],
      Event: [EVENT_H, ["E1", "x", 5, "h@x.com", 5, 30], ["E2", "y", 5, "h@x.com", 5, 30]],
    });
    expect(v.errors.map((e) => e.column ?? "row")).toEqual(expect.arrayContaining(["vip", "email", "row"]));
    const v2 = await build({ Guests: [["guest_id", "name"], ["G1", "A"]], Event: [EVENT_H, ["E1", "x", 5, "h@x.com", 5, 30]] });
    expect(v2.errors.filter((e) => e.row === 1).map((e) => e.column)).toEqual(["email", "vip"]);
  });
  it("warns (not blocks) when window <= gap or window > 120", async () => {
    const v = await build({ Guests: [GUEST_H, ["G1", "A", "a@x.com", "No"]], Event: [EVENT_H, ["E1", "x", 5, "h@x.com", 30, 200]] });
    expect(v.ok).toBe(true);
    expect(v.warnings.length).toBe(1);
    const v2 = await build({ Guests: [GUEST_H, ["G1", "A", "a@x.com", "No"]], Event: [EVENT_H, ["E1", "x", 5, "h@x.com", 30, 30]] });
    expect(v2.warnings[0].message).toMatch(/no reminders/);
  });
  it("helpers", () => {
    expect(parseYesNo("YES")).toBe(true);
    expect(parseYesNo("n")).toBe(false);
    expect(parseYesNo("vip")).toBeNull();
    expect(parseWholeNumber("60.0")).toBe(60);
    expect(parseWholeNumber("soon")).toBeNull();
    expect(parseWholeNumber("1.5")).toBeNull();
  });
});
