import type { Prisma } from "@prisma/client";
import { paymentAmount } from "./payment-workspace";

export async function recordRiderRewardPayoutNotice(
  tx: Pick<Prisma.TransactionClient, "booking" | "customerNotification">,
  payout: { reference: string; riderId: string; bookingId: string; totalCents: number; confirmedAt: Date },
) {
  const booking = await tx.booking.findUniqueOrThrow({
    where: { id: payout.bookingId, riderId: payout.riderId },
    select: { type: true, refCode: true },
  });
  await tx.customerNotification.createMany({
    data: [{
      sourceId: `rider:reward-payout:${payout.reference}`,
      customerId: payout.riderId,
      bookingId: payout.bookingId,
      category: booking.type,
      status: "DELIVERED",
      title: "Reward test payout confirmed",
      body: `${booking.refCode} · Xendit confirmed your ${paymentAmount(payout.totalCents / 100)} test payout. View it in Earnings.`,
      url: "/",
      createdAt: payout.confirmedAt,
      pushDeliveredAt: payout.confirmedAt,
    }],
    skipDuplicates: true,
  });
}
