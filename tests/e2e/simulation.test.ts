import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { makeDeps, fakeCaller } from "../helpers/db";
import { handleUpload, startEvent, submitTestReply } from "@/lib/agent/events";
import { runTick, reminderDue, acquireTickLock } from "@/lib/agent/tick";
import { sendGuestEmail } from "@/lib/agent/send";
import { events, guests, emailLog, uploads } from "@/db/schema";
import { buildReplyTo } from "@/lib/email/parse";
import { inviteEmail } from "@/lib/email/templates";

// Official files ship with YOURINBOX placeholders (rejected by design); swap in a test name first.
async function file(f: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.resolve(process.env.TEST_FILES_DIR ?? path.resolve(__dirname, "../../test_files"), f));
  wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => { if (typeof c.value === "string") c.value = c.value.replace(/YOURINBOX/g, "tester"); })));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function setup() {
  const ctx = await makeDeps();
  const up = await handleUpload(ctx.deps, "01_valid_demo_event.xlsx", await file("01_valid_demo_event.xlsx"));
  if (!up.ok) throw new Error("upload failed");
  const gid = async (code: string) => (await ctx.db.select().from(guests).where(eq(guests.guestCode, code)))[0].id;
  return { ...ctx, eventId: up.eventId, gid };
}

describe("end-to-end: demo event with fake clock and mock mail", () => {
  it("runs invites → replies → reminders → close with exact emails", async () => {
    const { deps, db, clock, transport, inbox, eventId, gid } = await setup();
    expect(transport.sent).toHaveLength(0); // nothing on upload

    await startEvent(deps, eventId);
    await runTick(deps);
    const invites = transport.sent.filter((m) => m.subject.includes("invited"));
    expect(invites).toHaveLength(12);
    expect(transport.sent.every((m) => m.subject.startsWith("[EV-DEMO] "))).toBe(true);
    expect(invites[0].replyTo).toBe("basilbrass.rsvp+ev-demo-g001@gmail.com");
    expect((await db.select().from(events))[0].status).toBe("collecting");

    // capacity 10. Replies in this order:
    clock.advanceMinutes(1);
    await submitTestReply(deps, eventId, await gid("G002"), "Yes coming +3"); // party 4
    clock.advanceSeconds(10);
    await submitTestReply(deps, eventId, await gid("G003"), "Sorry, can't make it"); // declined
    clock.advanceSeconds(10);
    await submitTestReply(deps, eventId, await gid("G005"), "maybe, let me check"); // clarification
    clock.advanceSeconds(10);
    await submitTestReply(deps, eventId, await gid("G006"), "pls remove me from this list"); // opt-out
    clock.advanceSeconds(10);
    // real-email path: plus-tag routing, quoted text stripped
    inbox.push({
      from: "tester@gmail.com",
      recipients: [buildReplyTo(deps.botAddress, "EV-DEMO", "G008")],
      date: clock.now(),
      text: "Yes coming, I'm Jain\n\nOn Mon, 1 Dec 2026, Basil <x@y.com> wrote:\n> please reply",
    });
    // bounce notice for G012 must not be treated as a reply
    inbox.push({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", headers: { "x-failed-recipients": "tester+g012@gmail.com" }, text: "Address not found" });
    await runTick(deps);
    const g8 = (await db.select().from(guests).where(eq(guests.guestCode, "G008")))[0];
    expect(g8.status).toBe("attending");
    expect(g8.dietary[0].category).toBe("jain");
    expect((await db.select().from(guests).where(eq(guests.guestCode, "G012")))[0].undeliverable).toBe(true);

    clock.advanceSeconds(30);
    await submitTestReply(deps, eventId, await gid("G007"), "Yes coming with my wife"); // VIP party 2
    clock.advanceSeconds(30);
    await submitTestReply(deps, eventId, await gid("G009"), "Yes coming +3"); // party 4 -> won't fit
    clock.advanceSeconds(30);
    await submitTestReply(deps, eventId, await gid("G010"), "Yes coming"); // solo, fits last seat
    clock.advanceSeconds(30);
    await submitTestReply(deps, eventId, await gid("G003"), "maybe actually"); // after decline -> no email

    // reminders: gap 3 min. Advance to +3:30 from invite -> reminder 1 for non-repliers
    clock.advanceMinutes(1);
    await runTick(deps);
    const r1 = transport.sent.filter((m) => m.subject.includes("Reminder:"));
    expect(r1.map((m) => m.to).sort()).toEqual(["tester+g001@gmail.com", "tester+g004@gmail.com", "tester+g011@gmail.com"]);

    // G005 answers the clarification unclearly -> unclear_final
    await submitTestReply(deps, eventId, await gid("G005"), "hmm");
    expect((await db.select().from(guests).where(eq(guests.guestCode, "G005")))[0].status).toBe("unclear_final");

    clock.advanceMinutes(3);
    await runTick(deps);
    clock.advanceMinutes(3);
    await runTick(deps); // no 3rd reminder
    const reminders = transport.sent.filter((m) => /Reminder/i.test(m.subject));
    expect(reminders).toHaveLength(6); // 3 guests x 2
    expect(transport.sent.filter((m) => m.subject.includes("Last reminder"))).toHaveLength(3);

    // close at +12 min
    clock.advanceMinutes(3);
    const before = transport.sent.length;
    await runTick(deps);
    const closing = transport.sent.slice(before);
    const subjects = closing.map((m) => m.subject);
    expect(subjects).toEqual([
      "[EV-DEMO] You're on the waitlist for Basil & Brass Demo Dinner",
      "[EV-DEMO] ESCALATION [G001]",
      "[EV-DEMO] ESCALATION [G004]",
      "[EV-DEMO] Final headcount",
    ]);
    expect(closing[0].to).toBe("tester+g009@gmail.com");
    expect(closing[0].text).toMatch(/venue .* is now full/);
    expect(closing.slice(1).every((m) => m.to === "tester+host@gmail.com")).toBe(true);

    const final = closing[3].text;
    expect(final.startsWith(
      [
        "G001 | NO_REPLY | 0",
        "G002 | ATTENDING | 4",
        "G003 | DECLINED | 0",
        "G004 | NO_REPLY | 0",
        "G005 | DECLINED | 0",
        "G006 | DECLINED | 0",
        "G007 | ATTENDING | 2",
        "G008 | ATTENDING | 1",
        "G009 | WAITLISTED | 0",
        "G010 | ATTENDING | 1",
        "G011 | NO_REPLY | 0",
        "G012 | NO_REPLY | 0",
        "",
        "Total headcount (including plus-ones): 8 / capacity 10",
        "",
        "Dietary requirements:",
        "Jain: 1",
        "",
        "Notes for host:",
      ].join("\n"),
    )).toBe(true);

    // declined / opted-out guests got nothing after their reply
    const after = (to: string) => transport.sent.filter((m) => m.to === to).length;
    expect(after("tester+g003@gmail.com")).toBe(1); // invite only
    expect(after("tester+g006@gmail.com")).toBe(1);
    expect(after("tester+g005@gmail.com")).toBe(2); // invite + one clarification
    expect((await db.select().from(events))[0].status).toBe("closed");

    // closing again is a no-op (exactly once)
    const n = transport.sent.length;
    clock.advanceMinutes(5);
    await runTick(deps);
    expect(transport.sent.length).toBe(n);

    // late reply is logged, not counted
    const out = await submitTestReply(deps, eventId, await gid("G011"), "Yes coming!");
    expect(out.kind).toBe("late");
  });

  it("invalid files: zero guest emails, host told when address is valid", async () => {
    const { deps, transport, db } = await makeDeps();
    for (const f of ["02_invalid_missing_event_sheet.xlsx", "03_invalid_empty_guest_list.xlsx", "04_invalid_guest_missing_email.xlsx", "05_invalid_no_host_email.xlsx", "06_invalid_duplicate_ids_bad_numbers.xlsx"]) {
      const r = await handleUpload(deps, f, await file(f));
      expect(r.ok).toBe(false);
    }
    expect(await db.select().from(events)).toHaveLength(0);
    expect(await db.select().from(guests)).toHaveLength(0);
    expect(transport.sent.map((m) => m.subject)).toEqual([
      "[EV-DEMO] Upload rejected — 1 problem found",
      "[EV-DEMO] Upload rejected — 2 problems found",
      "[EV-DEMO] Upload rejected — 4 problems found",
    ]);
    expect(transport.sent.every((m) => m.to === "tester+host@gmail.com")).toBe(true);
    expect((await db.select().from(uploads)).every((u) => u.status === "rejected")).toBe(true);
  });

  it("email caps and do-not-contact are enforced inside the send function", async () => {
    const { deps, db, transport, eventId } = await setup();
    await startEvent(deps, eventId);
    const ev = (await db.select().from(events))[0];
    const g = (await db.select().from(guests))[0];
    const built = inviteEmail({ eventCode: "EV-DEMO", eventName: "x", guestName: "y", closesAt: new Date(), tz: "Asia/Kolkata" });
    expect(await sendGuestEmail(deps, ev, g, "invite", built)).toBe("sent");
    expect(await sendGuestEmail(deps, ev, g, "invite", built, 2)).toBe("skipped"); // cap 1
    expect(await sendGuestEmail(deps, ev, g, "reminder", { ...built }, 1)).toBe("sent");
    expect(await sendGuestEmail(deps, ev, g, "reminder", { ...built }, 2)).toBe("sent");
    expect(await sendGuestEmail(deps, ev, g, "reminder", { ...built }, 3)).toBe("skipped"); // max 2
    await expect(sendGuestEmail(deps, ev, g, "invite", { ...built, subject: "no prefix" })).rejects.toThrow(/prefix/);
    const dnc = { ...(await db.select().from(guests))[1], doNotContact: true };
    expect(await sendGuestEmail(deps, ev, dnc, "invite", built)).toBe("skipped");
    expect(transport.sent).toHaveLength(3);
    expect(await db.select().from(emailLog)).toHaveLength(3);
  });

  it("reminder timing", () => {
    const base = { status: "invited", doNotContact: false, undeliverable: false, remindersSent: 0, lastEmailedAt: new Date(0) };
    expect(reminderDue(base, new Date(14 * 60000), 15, new Date(45 * 60000))).toBeNull();
    expect(reminderDue(base, new Date(15 * 60000), 15, new Date(45 * 60000))).toBe(1);
    expect(reminderDue({ ...base, status: "reminded_1", remindersSent: 1 }, new Date(15 * 60000), 15, null)).toBe(2);
    expect(reminderDue({ ...base, status: "reminded_2", remindersSent: 2 }, new Date(99 * 60000), 15, null)).toBeNull();
    expect(reminderDue({ ...base, status: "declined" }, new Date(99 * 60000), 15, null)).toBeNull();
    expect(reminderDue(base, new Date(50 * 60000), 15, new Date(45 * 60000))).toBeNull(); // after close
  });

  it("concurrent ticks never double-send", async () => {
    const { deps, transport, eventId } = await setup();
    await startEvent(deps, eventId);
    await Promise.all([runTick(deps), runTick(deps), runTick(deps)]);
    await runTick(deps);
    expect(transport.sent.filter((m) => m.subject.includes("invited"))).toHaveLength(12);
    expect(await acquireTickLock(deps)).not.toBeNull(); // lock released
  });

  it("AI outage: reply is queued, never lost, processed next tick (20 concurrent replies)", async () => {
    let down = true;
    const good = fakeCaller();
    const { deps, db, eventId } = await setup();
    deps.caller = async (s, u) => {
      if (down) throw Object.assign(new Error("503 UNAVAILABLE"), { status: 503 });
      return good(s, u);
    };
    await startEvent(deps, eventId);
    await runTick(deps);
    const gs = await db.select().from(guests);
    const replies = Array.from({ length: 20 }, (_, i) => submitTestReply(deps, eventId, gs[i % gs.length].id, `Yes coming ${i}`));
    const outs = await Promise.all(replies);
    expect(outs.every((o) => o.kind === "queued")).toBe(true);
    down = false;
    await runTick(deps);
    await runTick(deps);
    const after = await db.select().from(guests);
    expect(after.filter((g) => g.status === "attending")).toHaveLength(12);
  });
});
