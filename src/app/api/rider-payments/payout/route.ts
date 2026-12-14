import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readRiderPayoutStatus, recordRiderPayout, refreshXenditPayouts, reviewRiderPayout } from "@/lib/rider-payout-batch";
import { PaymentError } from "@/lib/payments";
import { rewardPayoutKind } from "@/lib/rider-reward-payout";
import { StaffError, staffRoute, text } from "@/lib/staff-http";
import { isLocalPayoutPreview, xenditTestKey } from "@/lib/xendit-test-payout";

function throwPayoutError(error: unknown): never {
  if (error instanceof PaymentError) throw new StaffError(error.message, error.status);
  throw error;
}

export const GET = staffRoute("finance", async req => {
  if (!isLocalPayoutPreview() && process.env.VERCEL_ENV !== "production") throw new StaffError("Payout preview is unavailable in this environment.", 403);
  const riderId = text(req.nextUrl.searchParams.get("rider"), 100);
  const reference = req.nextUrl.searchParams.get("reference");
  try {
    if (reference !== null) return NextResponse.json(await readRiderPayoutStatus(db, riderId, text(reference, 100)));
    const booking = req.nextUrl.searchParams.get("booking");
    return NextResponse.json(await reviewRiderPayout(
      db, riderId, rewardPayoutKind(req.nextUrl.searchParams.get("kind")), booking === null ? undefined : text(booking, 100),
    ));
  } catch (error) {
    throwPayoutError(error);
  }
});

export const POST = staffRoute("operations", async (req, staff) => {
  const { role } = staff;
  if (role !== "ADMIN" && role !== "SUPERADMIN") throw new StaffError("You do not have access to this action.", 403);
  const key = xenditTestKey();
  if (!key) throw new StaffError("Configure a Xendit development key with Money Out access to test payouts.", 503);
  const body = await req.json().catch(() => null);
  if (body?.action === "refresh") {
    await refreshXenditPayouts(db, key);
    return NextResponse.json({ checked: true });
  }
  const riderId = text(body?.riderId, 100);
  try {
    const actor = { uid: staff.id, name: staff.name, role };
    return NextResponse.json(await recordRiderPayout(db, riderId, actor, body, key));
  } catch (error) {
    throwPayoutError(error);
  }
});
