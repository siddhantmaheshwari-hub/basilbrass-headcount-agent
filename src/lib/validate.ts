import type { RawWorkbook, RawSheet } from "./excel";

export type Issue = { sheet: string; row?: number; column?: string; message: string };

export type ParsedGuest = { guestCode: string; name: string; email: string; vip: boolean; row: number };
export type ParsedEvent = {
  eventCode: string;
  name: string;
  venueCapacity: number;
  hostEmail: string;
  reminderGapMinutes: number;
  rsvpWindowMinutes: number;
};

export type ValidationResult = {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  event: Partial<ParsedEvent>;
  guests: ParsedGuest[];
  /** host email if it is present and valid, even when the file is rejected (so we can tell the host). */
  notifiableHostEmail: string | null;
};

export const GUEST_HEADERS = ["guest_id", "name", "email", "vip"] as const;
export const EVENT_HEADERS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
] as const;

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;
export function isValidEmail(s: string) {
  return EMAIL_RE.test(s.trim());
}

const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["no", "n", "false", "0"]);

export function parseYesNo(s: string): boolean | null {
  const v = s.trim().toLowerCase();
  if (YES.has(v)) return true;
  if (NO.has(v)) return false;
  return null;
}

/** The template ships with "YOURINBOX" placeholders; never email one (it is a real stranger's Gmail). */
export function isPlaceholderEmail(s: string) {
  return /yourinbox/i.test(s);
}

/** Accepts 60, "60", " 60 ", "60.0". Returns null for anything else. */
export function parseWholeNumber(s: string): number | null {
  const v = s.trim().replace(/,/g, "");
  if (!/^-?\d+(\.0+)?$/.test(v)) return null;
  return parseInt(v, 10);
}

function findSheet(wb: RawWorkbook, name: string): RawSheet | undefined {
  const target = name.toLowerCase();
  return wb.sheets.find((s) => s.name.trim().toLowerCase() === target);
}

export function validateWorkbook(wb: RawWorkbook): ValidationResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const event: Partial<ParsedEvent> = {};
  const guests: ParsedGuest[] = [];
  let notifiableHostEmail: string | null = null;

  const guestSheet = findSheet(wb, "Guests");
  const eventSheet = findSheet(wb, "Event");

  // ---- Event sheet ----
  if (!eventSheet) {
    errors.push({
      sheet: "Event",
      message: `The "Event" sheet is missing. Add a sheet named "Event" with the columns ${EVENT_HEADERS.join(", ")} (use the Download template button).`,
    });
  } else {
    const missing = EVENT_HEADERS.filter((h) => !eventSheet.headers.includes(h));
    for (const h of missing) {
      errors.push({ sheet: "Event", row: 1, column: h, message: `The "Event" sheet has no "${h}" column. Add it to the header row.` });
    }
    if (eventSheet.rows.length === 0) {
      errors.push({ sheet: "Event", row: 2, message: `The "Event" sheet has no event row. Fill in row 2 with the event details.` });
    } else if (eventSheet.rows.length > 1) {
      errors.push({
        sheet: "Event",
        row: eventSheet.rows[1].rowNumber,
        message: `The "Event" sheet has ${eventSheet.rows.length} event rows; it must have exactly one. Use one file per event.`,
      });
    }
    const r = eventSheet.rows[0];
    if (r && missing.length < EVENT_HEADERS.length) {
      const row = r.rowNumber;
      const v = r.values;
      const get = (k: string) => (v[k] ?? "").trim();

      const code = get("event_id");
      if (!code) errors.push({ sheet: "Event", row, column: "event_id", message: "The event has no event_id. Add one, e.g. EV-01." });
      else if (/[\[\]\r\n]/.test(code)) errors.push({ sheet: "Event", row, column: "event_id", message: `event_id "${code}" contains brackets or line breaks. Use letters, numbers and dashes, e.g. EV-01.` });
      else event.eventCode = code;

      const name = get("event_name");
      if (!name) warnings.push({ sheet: "Event", row, column: "event_name", message: "The event has no event_name; the event ID will be used as the name." });
      event.name = name || code || "Untitled event";

      const host = get("host_email").toLowerCase();
      if (!host) errors.push({ sheet: "Event", row, column: "host_email", message: "The event has no host_email. Add the host's email address so they can receive the final headcount." });
      else if (!isValidEmail(host)) errors.push({ sheet: "Event", row, column: "host_email", message: `host_email "${host}" is not a valid email address. Fix the address.` });
      else if (isPlaceholderEmail(host)) errors.push({ sheet: "Event", row, column: "host_email", message: `host_email "${host}" still contains the placeholder YOURINBOX. Replace it with a real address (check every sheet, not just Guests).` });
      else { event.hostEmail = host; notifiableHostEmail = host; }

      const num = (k: string, label: string) => {
        const raw = get(k);
        if (!raw) { errors.push({ sheet: "Event", row, column: k, message: `${label} (${k}) is empty. Enter a whole number greater than 0.` }); return null; }
        const n = parseWholeNumber(raw);
        if (n === null) { errors.push({ sheet: "Event", row, column: k, message: `${label} (${k}) is "${raw}", which is not a whole number. Enter a whole number greater than 0.` }); return null; }
        if (n <= 0) { errors.push({ sheet: "Event", row, column: k, message: `${label} (${k}) is ${n}. It must be greater than 0.` }); return null; }
        return n;
      };
      const cap = num("venue_capacity", "Venue capacity");
      const gap = num("reminder_gap_minutes", "Reminder gap");
      const win = num("rsvp_window_minutes", "RSVP window");
      if (cap !== null) event.venueCapacity = cap;
      if (gap !== null) event.reminderGapMinutes = gap;
      if (win !== null) event.rsvpWindowMinutes = win;
      if (gap !== null && win !== null && win <= gap) {
        warnings.push({ sheet: "Event", row, column: "rsvp_window_minutes", message: `The RSVP window (${win} min) is not longer than the reminder gap (${gap} min), so no reminders will be sent.` });
      }
      if (win !== null && win > 120) {
        warnings.push({ sheet: "Event", row, column: "rsvp_window_minutes", message: `The RSVP window is ${win} minutes; the owner expects the headcount within 2 hours (120 minutes).` });
      }
    }
  }

  // ---- Guests sheet ----
  if (!guestSheet) {
    errors.push({
      sheet: "Guests",
      message: `The "Guests" sheet is missing. Add a sheet named "Guests" with the columns ${GUEST_HEADERS.join(", ")} (use the Download template button).`,
    });
  } else {
    const missing = GUEST_HEADERS.filter((h) => !guestSheet.headers.includes(h));
    for (const h of missing) {
      errors.push({ sheet: "Guests", row: 1, column: h, message: `The "Guests" sheet has no "${h}" column. Add it to the header row.` });
    }
    if (guestSheet.rows.length === 0) {
      errors.push({ sheet: "Guests", message: `The guest list is empty. Add at least one guest below the header row of the "Guests" sheet.` });
    }
    if (missing.length === 0) {
      const seenIds = new Map<string, number>();
      const seenEmails = new Map<string, number>();
      for (const r of guestSheet.rows) {
        const row = r.rowNumber;
        const id = (r.values.guest_id ?? "").trim();
        const name = (r.values.name ?? "").trim();
        const email = (r.values.email ?? "").trim().toLowerCase();
        const vipRaw = (r.values.vip ?? "").trim();
        const who = id ? `Row ${row} (${id})` : `Row ${row}${name ? ` (${name})` : ""}`;
        let rowOk = true;

        if (!id) { errors.push({ sheet: "Guests", row, column: "guest_id", message: `${who} has no guest_id. Add a unique ID such as G0${String(row - 1).padStart(2, "0")}.` }); rowOk = false; }
        else if (seenIds.has(id.toLowerCase())) { errors.push({ sheet: "Guests", row, column: "guest_id", message: `${who} uses guest_id ${id}, which is already used on row ${seenIds.get(id.toLowerCase())}. Give each guest a unique ID.` }); rowOk = false; }
        else seenIds.set(id.toLowerCase(), row);

        if (!name) { errors.push({ sheet: "Guests", row, column: "name", message: `${who} has no name. Add the guest's name.` }); rowOk = false; }

        if (!email) { errors.push({ sheet: "Guests", row, column: "email", message: `${who} has no email — add one or remove the guest.` }); rowOk = false; }
        else if (!isValidEmail(email)) { errors.push({ sheet: "Guests", row, column: "email", message: `${who} has an invalid email "${email}" — fix the address or remove the guest.` }); rowOk = false; }
        else if (isPlaceholderEmail(email)) { errors.push({ sheet: "Guests", row, column: "email", message: `${who} still has the placeholder YOURINBOX in "${email}". Replace it with a real address.` }); rowOk = false; }
        else if (seenEmails.has(email)) { errors.push({ sheet: "Guests", row, column: "email", message: `${who} has the email ${email}, already used on row ${seenEmails.get(email)}. Each guest needs their own email address.` }); rowOk = false; }
        else seenEmails.set(email, row);

        let vip = false;
        if (!vipRaw) {
          warnings.push({ sheet: "Guests", row, column: "vip", message: `${who} has an empty vip value; treated as "No".` });
        } else {
          const p = parseYesNo(vipRaw);
          if (p === null) { errors.push({ sheet: "Guests", row, column: "vip", message: `${who} has vip "${vipRaw}". Use Yes or No.` }); rowOk = false; }
          else vip = p;
        }
        if (rowOk) guests.push({ guestCode: id, name, email, vip, row });
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, event, guests, notifiableHostEmail };
}

export function formatIssue(i: Issue): string {
  const where = [i.sheet ? `Sheet "${i.sheet}"` : "", i.row ? `row ${i.row}` : "", i.column ? `column "${i.column}"` : ""]
    .filter(Boolean)
    .join(", ");
  return where ? `${where}: ${i.message}` : i.message;
}
