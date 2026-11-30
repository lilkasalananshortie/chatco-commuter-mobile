import type { HailRequest } from "../../core/domain/types";
import type { TripDirection } from "./trip-direction";

/** The route a hail was sent for, and the units that matched it at that moment. */
export interface SentHail {
  route: TripDirection;
  unitIds: readonly string[];
}

// Outlives the dashboard, which unmounts on tab changes. Gone once the app is
// reopened: a restored hail names only one of the units that received it.
let remembered: { userId: string | undefined; hailId: string; expiresAt: number; sent: SentHail } | null = null;

export function rememberSentHail(userId: string | undefined, hail: HailRequest, sent: SentHail): void {
  remembered = { userId, hailId: hail.id, expiresAt: Date.parse(hail.expires_at ?? ""), sent };
}

/**
 * What this device knows about a hail, or null if it was not sent since the app
 * opened. Every unit's copy has its own id but the same expiry, and the server
 * may return any copy. Compared loosely because endpoints format it differently.
 */
export function findSentHail(userId: string | undefined, hail: HailRequest): SentHail | null {
  if (!remembered || remembered.userId !== userId) return null;
  if (remembered.hailId === hail.id) return remembered.sent;
  return Math.abs(Date.parse(hail.expires_at ?? "") - remembered.expiresAt) < 1000 ? remembered.sent : null;
}
