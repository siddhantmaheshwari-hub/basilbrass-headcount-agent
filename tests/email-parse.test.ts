import { describe, it, expect } from "vitest";
import { isOptOut, stripQuoted, buildReplyTo, extractPlusTags, guestTag, isBounce, bounceRecipients, isAutoReply, canonicalEmail } from "@/lib/email/parse";
import { inviteEmail, reminderEmail, clarificationEmail, waitlistEmail, escalationEmail, finalEmail, rejectedEmail } from "@/lib/email/templates";

describe("opt-out guardrail", () => {
  const yes = [
    "Please unsubscribe me",
    "pls remove me from this list",
    "STOP emailing me",
    "Leave me alone!",
    "Don't contact me again",
    "dont email me",
    "no more emails please",
    "stop",
    "Take me off this list",
    "do not email me",
  ];
  const no = [
    "Yes coming!",
    "Can't stop thinking about the food, see you there",
    "I won't be able to come",
    "Coming with wife, no nuts on my plate please",
    "Stop by? Sure, I'll attend",
  ];
  it.each(yes)("opt-out: %s", (s) => expect(isOptOut(s)).toBe(true));
  it.each(no)("not opt-out: %s", (s) => expect(isOptOut(s)).toBe(false));
});

describe("quoted text stripping", () => {
  it("cuts Gmail quote header and > lines", () => {
    const t = "Yes, coming with my wife.\n\nOn Mon, 1 Dec 2026 at 18:00, Basil & Brass RSVPs <basilbrass.rsvp@gmail.com> wrote:\n> Dear Neha,\n> You are invited";
    expect(stripQuoted(t)).toBe("Yes, coming with my wife.");
  });
  it("cuts wrapped On..wrote, signature, mobile footer, Outlook headers", () => {
    expect(stripQuoted("Sorry, travelling\nOn Mon, 1 Dec 2026 at 18:00, Basil <a@b.com>\nwrote:\n> hi")).toBe("Sorry, travelling");
    expect(stripQuoted("Count me in\n--\nRohan K\nCEO")).toBe("Count me in");
    expect(stripQuoted("Yes!\nSent from my iPhone")).toBe("Yes!");
    expect(stripQuoted("No sorry\n\nFrom: Basil <a@b.com>\nSent: Monday\nTo: me\nSubject: RSVP")).toBe("No sorry");
    expect(stripQuoted("> only quote")).toBe("");
  });
});

describe("routing tags", () => {
  it("builds and extracts the Reply-To plus tag", () => {
    const rt = buildReplyTo("BasilBrass.RSVP@gmail.com", "EV-07", "G004");
    expect(rt).toBe("basilbrass.rsvp+ev-07-g004@gmail.com");
    expect(extractPlusTags([`Basil <${rt}>`, "other@x.com"], "basilbrass.rsvp@gmail.com")).toEqual(["ev-07-g004"]);
    expect(extractPlusTags(["basilbrassrsvp+ev-07-g004@googlemail.com"], "basilbrass.rsvp@gmail.com")).toEqual(["ev-07-g004"]);
    expect(extractPlusTags(["someone+ev-07-g004@gmail.com"], "basilbrass.rsvp@gmail.com")).toEqual([]);
    expect(guestTag("EV 01/A", "g 1")).toBe("ev-01-a-g-1");
    expect(canonicalEmail("Me.Name+g001@Gmail.com")).toBe("mename@gmail.com");
  });
});

describe("bounce + auto-reply detection", () => {
  it("recognises mailer-daemon and extracts recipient", () => {
    expect(isBounce("mailer-daemon@googlemail.com", "Delivery Status Notification (Failure)", {})).toBe(true);
    expect(isBounce("guest@x.com", "Re: RSVP", {})).toBe(false);
    expect(isBounce("x@y.com", "Hi", { "x-failed-recipients": "a@example.com" })).toBe(true);
    expect(bounceRecipients({ "x-failed-recipients": "neha.joshi@example.com" }, "")).toEqual(["neha.joshi@example.com"]);
    expect(bounceRecipients({}, "Final-Recipient: rfc822; bob@example.com\nAction: failed")).toEqual(["bob@example.com"]);
    expect(bounceRecipients({}, "Your message wasn't delivered to amy@example.com because the address couldn't be found")).toEqual(["amy@example.com"]);
  });
  it("recognises auto replies", () => {
    expect(isAutoReply("Out of Office: back Monday", {})).toBe(true);
    expect(isAutoReply("Re: invite", { "auto-submitted": "auto-replied" })).toBe(true);
    expect(isAutoReply("Re: invite", { "auto-submitted": "no" })).toBe(false);
  });
});

describe("every email subject starts with [EVENT_ID]", () => {
  it.each(["EV-01", "EV-07", "CORP_2026"])("%s", (code) => {
    const now = new Date();
    const tz = "Asia/Kolkata";
    const all = [
      inviteEmail({ eventCode: code, eventName: "D", guestName: "A", closesAt: now, tz }),
      reminderEmail({ eventCode: code, eventName: "D", guestName: "A", closesAt: now, tz, n: 1 }),
      reminderEmail({ eventCode: code, eventName: "D", guestName: "A", closesAt: now, tz, n: 2 }),
      clarificationEmail({ eventCode: code, eventName: "D", guestName: "A", understood: "x", closesAt: now, tz }),
      waitlistEmail({ eventCode: code, eventName: "D", guestName: "A", partySize: 2 }),
      escalationEmail({ eventCode: code, eventName: "D", guestCode: "G004", guestName: "R", guestEmail: "r@x.com", emailsSent: 3, undeliverable: false }),
      finalEmail({ eventCode: code, report: "x" }),
      rejectedEmail({ eventCode: code, fileName: "f.xlsx", problems: ["a"] }),
    ];
    for (const e of all) expect(e.subject.startsWith(`[${code}] `)).toBe(true);
    expect(all[5].subject).toBe(`[${code}] ESCALATION [G004]`);
    expect(all[6].subject).toBe(`[${code}] Final headcount`);
    expect(all[7].subject).toBe(`[${code}] Upload rejected — 1 problem found`);
    expect(all[4].text).toMatch(/waitlist/);
    expect(all[4].text).toMatch(/venue .* is now full/);
    expect(all[0].text).toMatch(/Are you coming/);
    expect(all[0].text).toMatch(/bringing anyone/);
    expect(all[0].text).toMatch(/dietary/i);
  });
});
