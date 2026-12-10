import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/staff-access";

export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireStaffPage();
  const { kind, q } = await searchParams;
  if (kind === "ANNOUNCEMENT") redirect("/dashboard/incidents");
  const filters = new URLSearchParams();
  if (typeof kind === "string") filters.set("kind", kind);
  if (typeof q === "string") filters.set("q", q.trim().slice(0, 100));
  redirect("/dashboard/incidents/archive" + (filters.size ? `?${filters}` : ""));
}
