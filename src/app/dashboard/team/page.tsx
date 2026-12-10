import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/staff-access";

export default async function Page() {
  await requireStaffPage("support.manage");
  redirect("/dashboard/teams/customer-support/staff");
}
