import { describe, it, expect } from "vitest";
import { allocateSeats, mapNonAttending, type AllocGuest } from "@/lib/allocation";
import { aggregateDietary, formatFinalReport, dietaryLabel } from "@/lib/report";

let id = 0;
const g = (code: string, o: Partial<AllocGuest> = {}): AllocGuest => ({
  id: ++id, guestCode: code, vip: false, status: "attending", plusOnes: 0, repliedAt: new Date(2026, 0, 1, 10, id), dietary: [], ...o,
});
const t = (min: number) => new Date(2026, 0, 1, 10, min);

describe("allocateSeats", () => {
  it("capacity exactly full", () => {
    const r = allocateSeats([g("G1", { plusOnes: 1 }), g("G2", { plusOnes: 2 })], 5);
    expect(r.map((x) => [x.guestCode, x.finalStatus, x.seats])).toEqual([["G1", "ATTENDING", 2], ["G2", "ATTENDING", 3]]);
  });
  it("VIPs first even if they replied later; non-VIPs by reply time", () => {
    const r = allocateSeats([g("G1", { repliedAt: t(1) }), g("G2", { repliedAt: t(2) }), g("G3", { vip: true, repliedAt: t(9) })], 2);
    expect(r.find((x) => x.guestCode === "G3")!.finalStatus).toBe("ATTENDING");
    expect(r.find((x) => x.guestCode === "G1")!.finalStatus).toBe("ATTENDING");
    expect(r.find((x) => x.guestCode === "G2")!.finalStatus).toBe("WAITLISTED");
  });
  it("VIPs alone exceed capacity: second VIP party waitlisted, solo guest fills last seat", () => {
    const r = allocateSeats([g("G1", { vip: true, plusOnes: 2, repliedAt: t(1) }), g("G2", { vip: true, plusOnes: 2, repliedAt: t(2) }), g("G3", { repliedAt: t(0) })], 4);
    expect(r.map((x) => x.finalStatus)).toEqual(["ATTENDING", "WAITLISTED", "ATTENDING"]);
    expect(r.reduce((s, x) => s + x.seats, 0)).toBe(4);
  });
  it("party bigger than remaining seats is waitlisted, later solo guest still fits (never split)", () => {
    const r = allocateSeats([g("G1", { plusOnes: 2, repliedAt: t(1) }), g("G2", { plusOnes: 3, repliedAt: t(2) }), g("G3", { repliedAt: t(3) })], 4);
    expect(r.map((x) => [x.guestCode, x.finalStatus, x.seats])).toEqual([["G1", "ATTENDING", 3], ["G2", "WAITLISTED", 0], ["G3", "ATTENDING", 1]]);
  });
  it("ties broken by guest_id (natural order)", () => {
    const same = t(5);
    const r = allocateSeats([g("G10", { repliedAt: same }), g("G2", { repliedAt: same })], 1);
    expect(r.find((x) => x.guestCode === "G2")!.finalStatus).toBe("ATTENDING");
    expect(r.map((x) => x.guestCode)).toEqual(["G2", "G10"]);
  });
  it("never exceeds capacity (randomised)", () => {
    for (let k = 0; k < 200; k++) {
      const list = Array.from({ length: 15 }, (_, i) =>
        g(`G${i}`, { plusOnes: Math.floor(Math.random() * 4), vip: Math.random() < 0.3, status: Math.random() < 0.7 ? "attending" : "declined" }),
      );
      const cap = 1 + Math.floor(Math.random() * 20);
      expect(allocateSeats(list, cap).reduce((s, x) => s + x.seats, 0)).toBeLessThanOrEqual(cap);
    }
  });
  it("status mapping", () => {
    expect(mapNonAttending("declined")).toBe("DECLINED");
    expect(mapNonAttending("opted_out")).toBe("DECLINED");
    expect(mapNonAttending("unclear_final")).toBe("DECLINED");
    expect(mapNonAttending("clarification_sent")).toBe("DECLINED");
    for (const s of ["invited", "reminded_1", "reminded_2", "pending_invite"]) expect(mapNonAttending(s)).toBe("NO_REPLY");
  });
});

describe("final report format", () => {
  it("matches the case example exactly", () => {
    const results = [
      { id: 1, guestCode: "G001", finalStatus: "ATTENDING" as const, seats: 2 },
      { id: 2, guestCode: "G002", finalStatus: "DECLINED" as const, seats: 0 },
      { id: 3, guestCode: "G003", finalStatus: "WAITLISTED" as const, seats: 0 },
      { id: 4, guestCode: "G004", finalStatus: "NO_REPLY" as const, seats: 0 },
    ];
    const dietary = aggregateDietary(
      results,
      new Map([
        [1, [{ category: "vegetarian", count: 1 }, { category: "jain", count: 1 }]],
        [3, [{ category: "vegan", count: 1 }]],
      ]),
    );
    expect(formatFinalReport({ results, capacity: 60, dietary })).toBe(
      "G001 | ATTENDING | 2\nG002 | DECLINED | 0\nG003 | WAITLISTED | 0\nG004 | NO_REPLY | 0\n\nTotal headcount (including plus-ones): 2 / capacity 60\n\nDietary requirements:\nVegetarian: 1\nJain: 1\n",
    );
  });
  it("no dietary + notes after required sections", () => {
    const out = formatFinalReport({ results: [{ id: 1, guestCode: "G1", finalStatus: "ATTENDING", seats: 1 }], capacity: 5, dietary: [], notes: ["x"] });
    expect(out).toBe("G1 | ATTENDING | 1\n\nTotal headcount (including plus-ones): 1 / capacity 5\n\nDietary requirements:\nNone reported\n\nNotes for host:\n- x\n");
  });
  it("dietary only counts seated people, capped at party size", () => {
    const results = [
      { id: 1, guestCode: "G1", finalStatus: "ATTENDING" as const, seats: 2 },
      { id: 2, guestCode: "G2", finalStatus: "WAITLISTED" as const, seats: 0 },
    ];
    const d = aggregateDietary(results, new Map([[1, [{ category: "vegetarian", count: 5 }]], [2, [{ category: "vegetarian", count: 1 }]]]));
    expect(d).toEqual([{ label: "Vegetarian", count: 2 }]);
    expect(dietaryLabel("other(no onion)")).toBe("Other (no onion)");
    expect(dietaryLabel("gluten-free")).toBe("Gluten-free");
  });
});
