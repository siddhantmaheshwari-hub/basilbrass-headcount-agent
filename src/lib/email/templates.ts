/** Every outbound email is built here so the "[EVENT_ID] " subject prefix is enforced in one place. */

export type EmailType = "invite" | "reminder" | "clarification" | "waitlist" | "escalation" | "final" | "rejected";
export type Built = { subject: string; text: string };

export function withPrefix(eventCode: string, rest: string) {
  const code = eventCode.trim() || "EVENT";
  return `[${code}] ${rest}`;
}

export function formatTime(d: Date, tz: string) {
  return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz });
}

const SIGN = "Warm regards,\nThe Basil & Brass team";
const STOP = "If you would rather not receive these emails, just reply \"unsubscribe\".";

export function inviteEmail(p: { eventCode: string; eventName: string; guestName: string; closesAt: Date; tz: string }): Built {
  return {
    subject: withPrefix(p.eventCode, `You're invited: ${p.eventName} — please RSVP`),
    text: `Dear ${p.guestName},

You are invited to ${p.eventName}. Could you reply to this email and let us know:

1. Are you coming?
2. Are you bringing anyone with you? If yes, how many guests?
3. Any dietary requirements (for you and your guests)? e.g. vegetarian, Jain, vegan, allergies

A short reply in your own words is perfect — for example "Yes, coming with my wife, both vegetarian".
We need to finalise the headcount by ${formatTime(p.closesAt, p.tz)} today.

${SIGN}

${STOP}`,
  };
}

export function reminderEmail(p: { eventCode: string; eventName: string; guestName: string; closesAt: Date; tz: string; n: number }): Built {
  return {
    subject: withPrefix(p.eventCode, `${p.n === 2 ? "Last reminder" : "Reminder"}: RSVP for ${p.eventName}`),
    text: `Dear ${p.guestName},

${p.n === 2 ? "A last gentle reminder" : "A gentle reminder"} — we haven't heard from you about ${p.eventName}.
Please reply to this email by ${formatTime(p.closesAt, p.tz)} with:

1. Are you coming?
2. Are you bringing anyone? If yes, how many?
3. Any dietary requirements?

If we don't hear back by then, we won't be able to hold a seat for you.

${SIGN}

${STOP}`,
  };
}

export function clarificationEmail(p: {
  eventCode: string;
  eventName: string;
  guestName: string;
  understood: string;
  closesAt: Date;
  tz: string;
}): Built {
  return {
    subject: withPrefix(p.eventCode, `Quick check on your RSVP for ${p.eventName}`),
    text: `Dear ${p.guestName},

Thank you for your reply. We want to get your seat right, but we weren't fully sure what you meant.
What we understood: ${p.understood}

Could you reply with a clear answer to these three questions?

1. Are you coming? (Yes / No)
2. How many people in total, including you?
3. Any dietary requirements?

This is the only follow-up we will send. If we don't get a clear answer by ${formatTime(p.closesAt, p.tz)}, we will not be able to count you in.

${SIGN}`,
  };
}

export function waitlistEmail(p: { eventCode: string; eventName: string; guestName: string; partySize: number }): Built {
  return {
    subject: withPrefix(p.eventCode, `You're on the waitlist for ${p.eventName}`),
    text: `Dear ${p.guestName},

Thank you for confirming. Unfortunately the venue for ${p.eventName} is now full, so you are on the waitlist${p.partySize > 1 ? ` (party of ${p.partySize})` : ""}.
Your seat is NOT confirmed yet. We will contact you if a seat opens up.

We're sorry we can't confirm you right away.

${SIGN}`,
  };
}

export function escalationEmail(p: {
  eventCode: string;
  eventName: string;
  guestCode: string;
  guestName: string;
  guestEmail: string;
  emailsSent: number;
  undeliverable: boolean;
}): Built {
  return {
    subject: withPrefix(p.eventCode, `ESCALATION [${p.guestCode}]`),
    text: `VIP guest ${p.guestCode} (${p.guestName}, ${p.guestEmail}) did not reply before RSVPs closed for ${p.eventName}.

They are NOT counted in the final headcount.
Emails sent to this guest: ${p.emailsSent}${p.undeliverable ? "\nNote: emails to this address could not be delivered (bounced). Please check the address." : ""}

Please contact this guest personally. If they are coming, add their seats to the caterer order yourself.

— Basil & Brass Headcount Agent`,
  };
}

export function finalEmail(p: { eventCode: string; report: string }): Built {
  return { subject: withPrefix(p.eventCode, "Final headcount"), text: p.report };
}

export function rejectedEmail(p: { eventCode: string; fileName: string; problems: string[] }): Built {
  const n = p.problems.length;
  return {
    subject: withPrefix(p.eventCode, `Upload rejected — ${n} problem${n === 1 ? "" : "s"} found`),
    text: `Your guest list "${p.fileName}" was not accepted. No emails have been sent to any guest.

Please fix the following and upload the file again:

${p.problems.map((x, i) => `${i + 1}. ${x}`).join("\n")}

— Basil & Brass Headcount Agent`,
  };
}
