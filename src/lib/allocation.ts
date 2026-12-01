import type { DietaryItem } from "@/db/schema";

export type FinalStatus = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";

export type AllocGuest = {
  id: number;
  guestCode: string;
  vip: boolean;
  status: string;
  plusOnes: number;
  repliedAt: Date | null;
  dietary: DietaryItem[];
};

export type AllocResult = {
  id: number;
  guestCode: string;
  finalStatus: FinalStatus;
  seats: number;
};

/** Compare guest IDs naturally so G2 < G10. */
export function compareGuestCode(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** Map a non-attending guest's state to its final status. */
export function mapNonAttending(status: string): FinalStatus {
  switch (status) {
    case "declined":
    case "opted_out":
    case "unclear_final":
    case "clarification_sent": // asked to clarify, never answered -> not attending
      return "DECLINED";
    default:
      // pending_invite, invited, reminded_1, reminded_2 (incl. undeliverable)
      return "NO_REPLY";
  }
}

/**
 * Pure seat allocation. VIPs first, then everyone else; within each group by the time of the
 * reply that made them attending, tie-break guest_id. Parties are never split. A party that
 * does not fit is waitlisted and we keep checking later (smaller) parties.
 */
export function allocateSeats(guests: AllocGuest[], capacity: number): AllocResult[] {
  const attending = guests
    .filter((g) => g.status === "attending")
    .sort((a, b) => {
      if (a.vip !== b.vip) return a.vip ? -1 : 1;
      const ta = a.repliedAt ? a.repliedAt.getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.repliedAt ? b.repliedAt.getTime() : Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return compareGuestCode(a.guestCode, b.guestCode);
    });

  let remaining = Math.max(0, capacity);
  const out = new Map<number, AllocResult>();
  for (const g of attending) {
    const party = 1 + Math.max(0, g.plusOnes);
    if (party <= remaining) {
      remaining -= party;
      out.set(g.id, { id: g.id, guestCode: g.guestCode, finalStatus: "ATTENDING", seats: party });
    } else {
      out.set(g.id, { id: g.id, guestCode: g.guestCode, finalStatus: "WAITLISTED", seats: 0 });
    }
  }
  for (const g of guests) {
    if (!out.has(g.id)) out.set(g.id, { id: g.id, guestCode: g.guestCode, finalStatus: mapNonAttending(g.status), seats: 0 });
  }
  return [...out.values()].sort((a, b) => compareGuestCode(a.guestCode, b.guestCode));
}

export function totalSeats(results: AllocResult[]) {
  return results.reduce((s, r) => s + r.seats, 0);
}
