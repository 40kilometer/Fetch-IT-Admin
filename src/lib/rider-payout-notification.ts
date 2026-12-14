import type { Prisma } from "@prisma/client";
import { paymentAmount } from "./payment-workspace";

export async function recordRiderPayoutNotice(
  tx: Pick<Prisma.TransactionClient, "booking" | "customerNotification">,
  payout: { reference: string; riderId: string; bookingId: string; bookingCount: number;
    kind: "online" | "reward"; totalCents: number; confirmedAt: Date },
) {
  const booking = await tx.booking.findUniqueOrThrow({
    where: { id: payout.bookingId, riderId: payout.riderId },
    select: { type: true, refCode: true },
  });
  const reward = payout.kind === "reward";
  const bookingLabel = payout.bookingCount === 1 ? booking.refCode : `${payout.bookingCount} bookings`;
  await tx.customerNotification.createMany({
    data: [{
      sourceId: `rider:${reward ? "reward-payout" : "online-payout"}:${payout.reference}`,
      customerId: payout.riderId,
      bookingId: payout.bookingId,
      category: booking.type,
      status: "DELIVERED",
      title: reward ? "Reward credit test payout confirmed" : "Rider earnings test payout confirmed",
      body: `${bookingLabel} · Xendit confirmed your ${paymentAmount(payout.totalCents / 100)} test payout. View it in Earnings.`,
      url: "/",
      createdAt: payout.confirmedAt,
      pushDeliveredAt: payout.confirmedAt,
    }],
    skipDuplicates: true,
  });
}
