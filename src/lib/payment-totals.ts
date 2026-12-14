import type { Booking } from "@prisma/client";

type Payment = Pick<Booking, "status" | "paymentStatus" | "paymentMethod" | "totalFare" |
  "rewardDiscount" | "customerPaidAmount" | "demoCommission">;

const cents = (amount: Payment["totalFare"] | null) => Math.round(Number(amount ?? 0) * 100);

// Group by booking date, using current payment status. A refunded booking
// contributes only its actual payment to refunds and releases the voucher.
export function paymentTotals(rows: readonly Payment[]) {
  const cash = { collected: 0, vouchers: 0, refunded: 0 };
  const online = { collected: 0, vouchers: 0, refunded: 0 };
  let commission = 0;
  let completedOnlineVouchers = 0;
  for (const row of rows) {
    const channel = row.paymentMethod === "CASH" ? cash : online;
    const discount = cents(row.rewardDiscount);
    const paid = row.customerPaidAmount == null
      ? Math.max(0, cents(row.totalFare) - discount)
      : cents(row.customerPaidAmount);
    if (row.paymentStatus === "REFUNDED") {
      channel.refunded += paid;
      continue;
    }
    if (row.paymentStatus !== "PAID" || row.status === "CANCELLED") continue;
    channel.collected += paid;
    channel.vouchers += discount;
    if (channel === online && row.status === "DELIVERED" && row.demoCommission != null) {
      commission += cents(row.demoCommission);
      completedOnlineVouchers += discount;
    }
  }
  const pesos = (channel: typeof cash) => ({
    collected: channel.collected / 100, vouchers: channel.vouchers / 100, refunded: channel.refunded / 100,
  });
  return {
    cash: pesos(cash), online: pesos(online),
    commission: commission / 100, commissionAfterVouchers: (commission - completedOnlineVouchers) / 100,
  };
}
