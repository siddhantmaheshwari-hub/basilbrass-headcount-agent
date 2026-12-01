export const STATUS_LABEL: Record<string, string> = {
  validated: "Ready to start",
  sending_invites: "Sending invitations",
  collecting: "Collecting replies",
  closing: "Closing",
  closed: "Closed",
};

export const GUEST_STATUS: Record<string, { label: string; tone: string }> = {
  pending_invite: { label: "Not invited yet", tone: "muted" },
  invited: { label: "Invited", tone: "muted" },
  reminded_1: { label: "Reminded once", tone: "warn" },
  reminded_2: { label: "Reminded twice", tone: "warn" },
  clarification_sent: { label: "Asked to clarify", tone: "warn" },
  attending: { label: "Attending", tone: "ok" },
  declined: { label: "Declined", tone: "muted" },
  unclear_final: { label: "Unclear — not counted", tone: "danger" },
  opted_out: { label: "Asked to stop emails", tone: "muted" },
};

export function toneClass(tone: string) {
  switch (tone) {
    case "ok": return "bg-ok/15 text-ok";
    case "warn": return "bg-warn/15 text-warn";
    case "danger": return "bg-danger/15 text-danger";
    case "brass": return "bg-brass/20 text-brass";
    default: return "bg-line text-muted";
  }
}

export function inr(n: number) {
  return `₹${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("en-IN")}`;
}

export function fmtTime(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: process.env.NEXT_PUBLIC_TZ || "Asia/Kolkata" });
}

export function minutesLeft(d: string | Date | null | undefined) {
  if (!d) return null;
  return Math.ceil((new Date(d).getTime() - Date.now()) / 60000);
}
