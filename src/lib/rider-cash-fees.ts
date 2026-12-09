import { Prisma, type PrismaClient } from "@prisma/client";
import { readFareSnapshot } from "./fare-policy";
import { amountInCents, confirmationsMatch } from "./payment-policy";
import { riderFeeDeadline, type RiderFeeCharge } from "./rider-fee-deadline";

type CashBooking = {
  riderId: string; riderName: string; type: string; totalFare: Prisma.Decimal; fareBreakdown: Prisma.JsonValue;
  rewardStamps: number | null; rewardDiscount: Prisma.Decimal;
  customerPaidAmount: Prisma.Decimal | null; riderReceivedAmount: Prisma.Decimal | null;
  startedAt: Date | null;
};

async function readCashBookings(tx: Prisma.TransactionClient, riderId: string, search: string) {
  const rider = riderId ? Prisma.sql`AND b."riderId" = ${riderId}` : Prisma.empty;
  const query = search ? Prisma.sql`AND strpos(lower(u.name), lower(${search})) > 0` : Prisma.empty;
  return tx.$queryRaw<CashBooking[]>`SELECT b."riderId", u.name AS "riderName", b.type, b."totalFare", b."fareBreakdown",
      b."rewardStamps", b."rewardDiscount", b."customerPaidAmount", b."riderReceivedAmount", started."createdAt" AS "startedAt"
    FROM "Booking" b JOIN "User" u ON u.id = b."riderId"
    LEFT JOIN LATERAL (
      SELECT e."createdAt" FROM "BookingEvent" e
      WHERE e."bookingId" = b.id AND e."riderId" = b."riderId"
        AND e.action = 'STATUS_CHANGED' AND e."toStatus" = 'IN_TRANSIT'
      ORDER BY e."createdAt" LIMIT 1
    ) started ON true
    WHERE b.status = 'DELIVERED' AND b."paymentMethod" = 'CASH' AND b."paymentStatus" = 'PAID'
      AND u.role = 'RIDER'
      AND ((b."customerPaidAt" IS NOT NULL AND b."riderReceivedAt" IS NOT NULL) OR (b.type = 'RIDE' AND b."rewardStamps" = 20))
      ${rider} ${query}`;
}

function summarizeCashFees(bookings: CashBooking[]) {
  let collectedCents = 0;
  let feeCents = 0;
  let faresNeedingReview = 0;
  const charges: RiderFeeCharge[] = [];
  for (const booking of bookings) {
    const total = booking.totalFare.toString();
    const cents = amountInCents(total);
    const cashDue = booking.totalFare.minus(booking.rewardDiscount);
    const covered = booking.type === "RIDE" && booking.rewardStamps === 20 && cashDue.isZero();
    if (cents === null || (!covered && !confirmationsMatch(booking.customerPaidAmount?.toString(), booking.riderReceivedAmount?.toString(), cashDue.toString()))) {
      faresNeedingReview++;
      continue;
    }
    const breakdown = booking.fareBreakdown;
    const fare = readFareSnapshot(breakdown, total);
    if (!fare && breakdown && typeof breakdown === "object" && ("pricingVersion" in breakdown || "bookingFee" in breakdown)) {
      faresNeedingReview++;
      continue;
    }
    const cash = Math.round(cashDue.toNumber() * 100);
    const transport = cents - Math.round((fare?.bookingFee ?? 0) * 100);
    collectedCents += cash;
    const amountCents = Math.max(0, cash - transport);
    feeCents += amountCents;
    if (amountCents > 0) charges.push({ amountCents, startedAt: booking.startedAt });
  }
  return { collectedCents, feeCents, faresNeedingReview, charges };
}

type FeeTestTotal = { riderId: string; riderName: string; paidCents: number; pendingCents: number };
async function readTestFeeTotals(tx: Prisma.TransactionClient, riderId: string, search: string) {
  const rider = riderId ? Prisma.sql`AND t."riderId" = ${riderId}` : Prisma.empty;
  const query = search ? Prisma.sql`AND strpos(lower(u.name), lower(${search})) > 0` : Prisma.empty;
  return tx.$queryRaw<FeeTestTotal[]>`SELECT t."riderId", u.name AS "riderName",
      COALESCE(sum(t."amountCents") FILTER (WHERE t.status = 'PAID'), 0)::int AS "paidCents",
      COALESCE(sum(t."amountCents") FILTER (WHERE t.status = 'PENDING'), 0)::int AS "pendingCents"
    FROM "RiderFeeXenditTestCheckout" t JOIN "User" u ON u.id = t."riderId"
    WHERE u.role = 'RIDER' AND t.status IN ('PAID', 'PENDING') ${rider} ${query}
    GROUP BY t."riderId", u.name`;
}

export async function readOutstandingRiderFees(db: PrismaClient, search: string) {
  return db.$transaction(async tx => {
    const [bookings, testTotals] = await Promise.all([readCashBookings(tx, "", search), readTestFeeTotals(tx, "", search)]);
    const byRider = new Map<string, { id: string; name: string; bookings: CashBooking[]; test?: FeeTestTotal }>();
    for (const booking of bookings) {
      const group = byRider.get(booking.riderId) ?? { id: booking.riderId, name: booking.riderName, bookings: [] };
      group.bookings.push(booking);
      byRider.set(booking.riderId, group);
    }
    for (const test of testTotals) {
      const group = byRider.get(test.riderId) ?? { id: test.riderId, name: test.riderName, bookings: [] };
      byRider.set(test.riderId, { ...group, test });
    }
    const charged = Array.from(byRider.values(), ({ id, name, bookings: rows, test }) => {
      const { feeCents, charges } = summarizeCashFees(rows);
      return { id, name, feeCents, charges, test };
    }).filter(rider => rider.feeCents > 0 || rider.test);
    if (!charged.length) return [];
    const ledger = await tx.riderFeeRemittance.groupBy({
      by: ["riderId"], where: { riderId: { in: charged.map(rider => rider.id) } }, _sum: { amount: true },
    });
    const remittances = new Map(ledger.map(entry => [entry.riderId, Math.round(Number(entry._sum.amount ?? 0) * 100)]));
    return charged.map(({ test, charges, ...rider }) => {
      const remittedCents = remittances.get(rider.id) ?? 0;
      const dueCents = Math.max(0, rider.feeCents - remittedCents);
      return { ...rider, remittedCents, dueCents, deadline: riderFeeDeadline(charges, remittedCents),
        test: test ? { ...test, dueCents: Math.max(0, dueCents - test.paidCents), deadline: riderFeeDeadline(charges, remittedCents + test.paidCents) } : null };
    }).filter(rider => rider.dueCents > 0 || rider.test)
      .sort((a, b) => b.dueCents - a.dueCents || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function readRiderCashActivity(db: PrismaClient, riderId: string, page = 1) {
  const pageSize = 20;
  return db.$transaction(async tx => {
    const [bookings, ledger, history, [test], testHistory] = await Promise.all([
      readCashBookings(tx, riderId, ""),
      tx.riderFeeRemittance.aggregate({ where: { riderId }, _sum: { amount: true } }),
      tx.riderFeeRemittance.findMany({
        where: { riderId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize + 1,
        select: { id: true, amount: true, reference: true, createdAt: true, reason: true,
          reverses: { select: { reference: true } }, reversedBy: { select: { id: true } } },
      }),
      readTestFeeTotals(tx, riderId, ""),
      tx.$queryRaw<{ reference: string | null; amountCents: number; status: string; recordedAt: Date }[]>
        `SELECT "providerPaymentId" AS reference, "amountCents", status, COALESCE("paidAt", "createdAt") AS "recordedAt"
          FROM "RiderFeeXenditTestCheckout" WHERE "riderId" = ${riderId} AND status IN ('PAID', 'PENDING')
          ORDER BY COALESCE("paidAt", "createdAt") DESC LIMIT 20`,
    ]);
    const { collectedCents, feeCents, faresNeedingReview, charges } = summarizeCashFees(bookings);
    const remittedCents = Math.round(Number(ledger._sum.amount ?? 0) * 100);
    const dueCents = Math.max(0, feeCents - remittedCents);
    return {
      collected: collectedCents / 100, riderEarnings: (collectedCents - feeCents) / 100,
      bookingFees: feeCents / 100, remitted: remittedCents / 100, outstanding: dueCents / 100,
      credit: Math.max(0, remittedCents - feeCents) / 100, faresNeedingReview, hasMoreHistory: history.length > pageSize,
      deadline: riderFeeDeadline(charges, remittedCents),
      test: test ? { ...test, dueCents: Math.max(0, dueCents - test.paidCents),
        deadline: riderFeeDeadline(charges, remittedCents + test.paidCents), history: testHistory } : null,
      history: history.slice(0, pageSize).map(({ amount, createdAt, reverses, reversedBy, ...entry }) => ({
        ...entry, amount: Number(amount), createdAt: createdAt.toISOString(),
        reversalOf: reverses?.reference ?? null, reversed: !!reversedBy,
      })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export type RiderCashActivityData = Awaited<ReturnType<typeof readRiderCashActivity>>;
