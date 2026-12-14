import { Prisma } from "@prisma/client";
import { calculateCashFeeTotals, type CashFeeBooking } from "./rider-cash-fee-calculation";

// Immutable seed IDs, never an email suffix or a client-supplied role.
const batch = 'demo_activity_rider_qa_20261213_v1_';

const qaRiders = [
  'car21', 'car22', 'car23', 'car24', 'car25', 'car26',
  'moto21', 'moto22', 'moto23', 'tri21', 'tri22', 'tri23', 'low2',
].map(code => batch + code);

function isQaRider(id: string) {
  return qaRiders.includes(id);
}

const testCustomers = new Set([
  "demo_activity_rider_qa_20261210_v1_reward",
  "demo_activity_rider_qa_20261213_v1_reward2",
  "demo_activity_phone_qa_20261213_v1_reward3",
]);
const phoneRiders = new Set(["car31", "car32", "moto31", "moto32", "tri31", "tri32"]
  .map(code => `demo_activity_phone_qa_20261213_v1_${code}`));

export function rewardPayoutKind(value: unknown): "online" | "reward" {
  return value === "reward" ? "reward" : "online";
}

export async function readRewardPayoutBookings(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  { search = "", riderId, ids }: { search?: string; riderId?: string; ids?: string[] } = {},
) {
  type RewardBooking = CashFeeBooking & {
    refCode: string; riderId: string; riderName: string; customerId: string;
    demoPayoutAt: Date | null; demoPayoutReference: string | null;
  };
  const nameFilter = search ? Prisma.sql`AND strpos(lower(u.name), lower(${search})) > 0` : Prisma.empty;
  const riderFilter = riderId ? Prisma.sql`AND b."riderId" = ${riderId}` : Prisma.empty;
  const idFilter = ids?.length ? Prisma.sql`AND b.id IN (${Prisma.join(ids)})` : Prisma.empty;
  const bookings = await tx.$queryRaw<RewardBooking[]>`
    SELECT b.id, b."refCode", b."riderId", u.name AS "riderName", b."customerId", b.type,
      b."totalFare", b."fareBreakdown", b."rewardDiscount", b."rewardStamps",
      b."customerPaidAmount", b."riderReceivedAmount", b."demoPayoutAt", b."demoPayoutReference"
    FROM "Booking" b JOIN "User" u ON u.id = b."riderId"
    WHERE b.status = 'DELIVERED' AND b."paymentMethod" = 'CASH' AND b."paymentStatus" = 'PAID'
      AND b.currency = 'PHP' AND b."rewardDiscount" > 0 AND u.role = 'RIDER'
      AND ((b."customerPaidAt" IS NOT NULL AND b."riderReceivedAt" IS NOT NULL)
        OR (b.type = 'RIDE' AND b."rewardStamps" = 20))
      ${nameFilter} ${riderFilter} ${idFilter}
    ORDER BY b."createdAt", b.id
  `;
  return bookings.map(booking => ({
    ...booking,
    cents: calculateCashFeeTotals([booking]).rewardCreditCents,
    eligibleForTestPayout: testCustomers.has(booking.customerId) &&
      (phoneRiders.has(booking.riderId) || isQaRider(booking.riderId)),
  })).filter(booking => booking.cents > 0);
}
