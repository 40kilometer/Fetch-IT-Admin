export const payoutSortOptions = [
  { value: "recent", label: "Most recent" },
  { value: "highest", label: "Highest to lowest" },
  { value: "lowest", label: "Lowest to highest" },
] as const;

export type PayoutSort = typeof payoutSortOptions[number]["value"];

export function parsePayoutSort(value: string): PayoutSort {
  return payoutSortOptions.find(option => option.value === value)?.value ?? "recent";
}

export function comparePayoutRows(sort: PayoutSort, a: { id: string; cents: number; time: number }, b: typeof a) {
  const byRecent = b.time - a.time || a.id.localeCompare(b.id);
  if (sort === "highest") return b.cents - a.cents || byRecent;
  if (sort === "lowest") return a.cents - b.cents || byRecent;
  return byRecent;
}
