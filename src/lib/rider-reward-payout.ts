import { onlineFunding } from "./online-funding";
import { Prisma } from "@prisma/client";
import { calculateCashFeeTotals, type CashFeeBooking } from "./rider-cash-fee-calculation";
import { isLocalPayoutPreview, onlineTestPaymentPrefixes } from "./xendit-test-payout";
import { ONLINE_SHARE_PAID, REWARD_SHARE_PAID } from "./payout-shares";

// Immutable seed IDs, never an email suffix or a client-supplied role.
const batch = 'demo_activity_rider_qa_20261213_v1_';

const qaRiders = [
  'car21', 'car22', 'car23', 'car24', 'car25', 'car26',
  'moto21', 'moto22', 'moto23', 'tri21', 'tri22', 'tri23', 'low2',
].map(code => batch + code);

function isQaRider(id: string) {
  return qaRiders.includes(id);
}

// Team test accounts use normal dispatch. Payout eligibility still checks exact account IDs.
const teamBatch = "demo_activity_team_20261214_v1_";
const phoneBatch = "demo_activity_phone_qa_20261214_v1_";
const testCustomers = new Set([
  "demo_activity_rider_qa_20261210_v1_reward",
  "demo_activity_rider_qa_20261213_v1_reward2",
  "demo_activity_phone_qa_20261213_v1_reward3",
  phoneBatch + "reward4",
  teamBatch + "reward5",
  teamBatch + "reward6",
  ...Array.from({ length: 11 }, (_, index) => teamBatch + `team${index + 1}`),
]);
const testRiders = new Set([
  ...["car31", "car32", "moto31", "moto32", "tri31", "tri32", "cover1"].map(code => `demo_activity_phone_qa_20261213_v1_${code}`),
  ...["car41", "car42", "moto41", "moto42", "tri41", "tri42", "cover2", "low41", "low42"].map(code => phoneBatch + code),
  ...["car51", "car52", "moto51", "moto52", "tri51", "tri52", "cover3", "low51", "low52"].map(code => teamBatch + code),
]);

export function rewardPayoutKind(value: unknown): "online" | "reward" {
  return value === "reward" ? "reward" : "online";
}

export async function readRewardPayoutBookings(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  { search = "", riderId, ids }: { search?: string; riderId?: string; ids?: string[] } = {},
) {
  type RewardBooking = CashFeeBooking & {
    paymentMethod: string; demoRiderEarnings: Prisma.Decimal | null; refCode: string; riderId: string; riderName: string; customerId: string;
    demoPayoutAt: Date | null; demoPayoutReference: string | null; paymentReference: string | null;
    deliveredAt: Date | null; createdAt: Date;
    onlineSharePaid: boolean; rewardSharePaid: boolean; pendingKind: "online" | "reward" | null;
    pendingForBooking: boolean;
  };
  const nameFilter = search ? Prisma.sql`AND strpos(lower(u.name), lower(${search})) > 0` : Prisma.empty;
  const riderFilter = riderId ? Prisma.sql`AND b."riderId" = ${riderId}` : Prisma.empty;
  const idFilter = ids?.length ? Prisma.sql`AND b.id IN (${Prisma.join(ids)})` : Prisma.empty;
  const bookings = await tx.$queryRaw<RewardBooking[]>`
    SELECT b.id, b."paymentMethod", b."demoRiderEarnings", b."refCode", b."riderId", u.name AS "riderName", b."customerId", b.type,
      b."totalFare", b."fareBreakdown", b."rewardDiscount", b."rewardStamps",
      b."customerPaidAmount", b."riderReceivedAmount", b."demoPayoutAt", b."demoPayoutReference", b."paymentReference",
      b."deliveredAt", b."createdAt",
      EXISTS (SELECT 1 FROM "PaymentEvent" e WHERE e."bookingId" = b.id AND e.action = ${ONLINE_SHARE_PAID}) AS "onlineSharePaid",
      EXISTS (SELECT 1 FROM "PaymentEvent" e WHERE e."bookingId" = b.id AND e.action = ${REWARD_SHARE_PAID}) AS "rewardSharePaid",
      CASE WHEN p.reference IS NOT NULL THEN COALESCE(p.review->>'kind', 'online') END AS "pendingKind",
      COALESCE(p.reference = b."demoPayoutReference", false) AS "pendingForBooking"
    FROM "Booking" b JOIN "User" u ON u.id = b."riderId"
    LEFT JOIN "XenditTestPayout" p ON p."riderId" = b."riderId" AND p.status = 'PROCESSING'
    WHERE b.status = 'DELIVERED' AND b."paymentStatus" = 'PAID'
      AND b.currency = 'PHP' AND b."rewardDiscount" > 0 AND u.role = 'RIDER'
      AND ((b."paymentMethod" <> 'CASH' AND b."demoRiderEarnings" > 0)
        OR (b."paymentMethod" = 'CASH' AND ((b."customerPaidAt" IS NOT NULL AND b."riderReceivedAt" IS NOT NULL)
        OR (b.type = 'RIDE' AND b."rewardStamps" = 20))))
      ${nameFilter} ${riderFilter} ${idFilter}
    ORDER BY b."createdAt", b.id
  `;
  const localPreview = isLocalPayoutPreview();
  return bookings.map(booking => ({
    ...booking,
    cents: booking.paymentMethod === "CASH" ? calculateCashFeeTotals([booking]).rewardCreditCents
      : onlineFunding(booking.demoRiderEarnings, booking.rewardDiscount).rewardCents,
    eligibleForTestPayout: booking.paymentMethod === "CASH" && testCustomers.has(booking.customerId) &&
      (testRiders.has(booking.riderId) || isQaRider(booking.riderId)),
    eligibleForOnlineTestPayout: booking.paymentMethod !== "CASH" && (localPreview ||
      onlineTestPaymentPrefixes.some(prefix => booking.paymentReference?.startsWith(prefix))),
    rewardPaid: Boolean(booking.demoPayoutAt) || booking.rewardSharePaid,
  })).filter(booking => booking.cents > 0);
}
