export const paymentRecordsPath = "/dashboard/finance";
export const paymentChannels = [["online", "Online"], ["cash", "Cash"]] as const;
export const paymentFilters = {
  online: [["all", "All"], ["paid", "Paid"], ["refunded", "Refunded"]],
  cash: [["all", "All"], ["confirmed", "Confirmed"], ["covered", "Covered by rewards"]],
} as const;
export type PaymentChannel = typeof paymentChannels[number][0];
export type PaymentFilter = typeof paymentFilters[PaymentChannel][number][0];

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const date = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" });

export function paymentAmount(amount: { toString(): string }) {
  return pesos.format(Number(amount.toString()));
}

export function paymentDate(value: Date) {
  return date.format(value);
}
