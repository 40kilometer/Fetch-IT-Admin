import type { Prisma } from "@prisma/client";
import { PAYMENT_METHOD_LABEL } from "./payment-policy";

export const paymentRecordsPath = "/dashboard/finance";
export const riderPaymentsPath = "/dashboard/rider-payments";

export const paymentChannels = [["online", "Online"], ["cash", "Cash"]] as const;
export const paymentFilters = {
  online: [["all", "All"], ["paid", "Paid"], ["refunded", "Refunded"]],
  cash: [["all", "All"], ["confirmed", "Confirmed"], ["covered", "Covered by rewards"]],
} as const;
export const riderPaymentViews = [
  ["to-pay", "Fetch-It pays riders"],
  ["reward-credits", "Reward credits"],
  ["rider-fees", "Riders pay Fetch-It"],
] as const;
export const riderFeeBalanceModes = [["test", "Test Mode"], ["actual", "Actual balances"]] as const;

export type PaymentChannel = typeof paymentChannels[number][0];
export type PaymentFilter = typeof paymentFilters[PaymentChannel][number][0];
export type RiderPaymentView = typeof riderPaymentViews[number][0];
export type RiderFeeBalanceMode = typeof riderFeeBalanceModes[number][0];

export function displayedFeeDueCents(actualDueCents: number, test: { dueCents: number } | null, mode: RiderFeeBalanceMode) {
  return mode === "test" ? test?.dueCents ?? actualDueCents : actualDueCents;
}

const onlineMethods = Object.keys(PAYMENT_METHOD_LABEL).filter((method): method is Exclude<keyof typeof PAYMENT_METHOD_LABEL, "CASH"> => method !== "CASH");

export function riderPayoutWhere(): Prisma.BookingWhereInput {
  return {
    paymentMethod: { in: onlineMethods },
    status: "DELIVERED",
    riderId: { not: null },
    demoPayoutAt: null,
    paymentStatus: "PAID",
    demoRiderEarnings: { gt: 0 },
  };
}

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const date = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" });
const dateTime = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });

export function paymentAmount(amount: { toString(): string }) {
  return pesos.format(Number(amount.toString()));
}

export function paymentDate(value: Date) {
  return date.format(value);
}

export function payoutArrival(value: string) {
  return `${dateTime.format(new Date(value))} PH time`;
}
