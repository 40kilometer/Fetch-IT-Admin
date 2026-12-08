import { Prisma, type Booking, type PrismaClient } from "@prisma/client";
import { PAGE_SIZE } from "./operations";
import type { PaymentChannel, PaymentFilter } from "./payment-workspace";

type PaymentRow = Pick<Booking, "id" | "refCode" | "paymentMethod" | "paymentStatus" | "totalFare" |
  "customerPaidAmount" | "paidAt" | "customerPaidAt" | "createdAt" | "demoPayoutAt"> & {
    customerName: string;
    riderName: string | null;
    rewardCovered: boolean;
  };

const rewardCovered = Prisma.sql`b."status" = 'DELIVERED' AND b."rewardStamps" = 20
  AND b."totalFare" > 0 AND b."rewardDiscount" = b."totalFare"`;
const cashDue = Prisma.sql`b."totalFare" - b."rewardDiscount"`;
const cashConfirmed = Prisma.sql`b."customerPaidAt" IS NOT NULL AND b."riderReceivedAt" IS NOT NULL
  AND ${cashDue} > 0 AND b."customerPaidAmount" = ${cashDue} AND b."riderReceivedAmount" = ${cashDue}`;

export async function getBookingRewardDiscount(db: PrismaClient, id: string) {
  const [booking] = await db.$queryRaw<{ rewardDiscount: Prisma.Decimal }[]>`
    SELECT "rewardDiscount" FROM "Booking" WHERE id = ${id}`;
  return booking?.rewardDiscount;
}

export async function getPaymentRecords(db: PrismaClient, channel: PaymentChannel, filter: PaymentFilter, search: string, requestedPage: number) {
  const cash = filter === "covered" ? rewardCovered : filter === "confirmed" ? cashConfirmed
    : Prisma.sql`(${cashConfirmed}) OR (${rewardCovered})`;
  const online = filter === "paid" ? Prisma.sql`b."paymentStatus" = 'PAID'` : filter === "refunded"
    ? Prisma.sql`b."paymentStatus" = 'REFUNDED'` : Prisma.sql`b."paymentStatus" IN ('PAID', 'REFUNDED')`;
  const status = channel === "cash"
    ? Prisma.sql`b."paymentMethod" = 'CASH' AND b."paymentStatus" = 'PAID' AND (${cash})`
    : Prisma.sql`b."paymentMethod" <> 'CASH' AND (${online})`;

  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const match = search ? Prisma.sql`AND (b."refCode" ILIKE ${pattern} OR b."paymentReference" ILIKE ${pattern}
    OR customer."name" ILIKE ${pattern} OR rider."name" ILIKE ${pattern})` : Prisma.empty;
  const records = Prisma.sql`FROM "Booking" b
    JOIN "User" customer ON customer.id = b."customerId"
    LEFT JOIN "User" rider ON rider.id = b."riderId"
    WHERE ${status} ${match}`;

  return db.$transaction(async tx => {
    const [count] = await tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total ${records}`;
    const total = Number(count.total);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPage, pages);
    const bookings = await tx.$queryRaw<PaymentRow[]>`SELECT b.id, b."refCode", b."paymentMethod", b."paymentStatus",
      b."totalFare", b."customerPaidAmount", b."paidAt", b."customerPaidAt", b."createdAt", b."demoPayoutAt",
      customer."name" AS "customerName", rider."name" AS "riderName", COALESCE(${rewardCovered}, false) AS "rewardCovered"
      ${records} ORDER BY b."createdAt" DESC, b.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`;
    return { bookings, total, pages, page };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
