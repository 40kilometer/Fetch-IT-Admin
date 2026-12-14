export const ONLINE_SHARE_PAID = "DEMO_ONLINE_SHARE_PAID";
export const REWARD_SHARE_PAID = "DEMO_REWARD_SHARE_PAID";
export const PARTIAL_PAYOUT_PREFIX = "PARTIAL-";

export function payoutReservationAvailable(reference: string | null) {
  return reference === null || reference.startsWith(PARTIAL_PAYOUT_PREFIX);
}
