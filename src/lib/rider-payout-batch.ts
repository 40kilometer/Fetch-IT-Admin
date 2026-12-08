import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { demoPayoutEntries, type StaffPayoutActor } from "./demo-payments";
import { amountInCents, isDemoPayment } from "./payment-policy";
import { riderPayoutWhere } from "./payment-workspace";
import { PaymentError } from "./payments";
import {
  isLocalPayoutPreview, isPayoutMethod, payoutPayload, requestTestPayout, testPayoutDestination, testPayoutDestinations, xenditTestKey,
  type PayoutMethod, type ProviderResult, type TestPayoutPayload,
} from "./xendit-test-payout";

const batchLimit = 100;
const select = {
  id: true, refCode: true, riderId: true, status: true, paymentMethod: true, paymentStatus: true, currency: true,
  demoRiderEarnings: true, demoPayoutAt: true, demoPayoutReference: true, paymentReference: true,
} satisfies Prisma.BookingSelect;
type Booking = Prisma.BookingGetPayload<{ select: typeof select }>;
type TestDestination = NonNullable<ReturnType<typeof testPayoutDestination>>;
type Review = ReturnType<typeof describeBatch> & {
  riderName: string;
  destination: TestDestination["display"];
  method?: PayoutMethod;
  reference: string;
  hasMore: boolean;
};
type Attempt = {
  reference: string;
  riderId: string;
  review: Review;
  payload: TestPayoutPayload;
  actor: StaffPayoutActor;
} & ProviderResult;

const testReferences = ["TEST-", "DEMO-"];

export function payoutQueueFilter(): Prisma.BookingWhereInput {
  if (isLocalPayoutPreview()) return riderPayoutWhere();
  return {
    ...riderPayoutWhere(), currency: "PHP",
    OR: testReferences.map(prefix => ({ paymentReference: { startsWith: prefix } })),
  };
}

function describeBatch(riderId: string, destination: TestDestination, bookings: Booking[]) {
  const items = bookings.map(row => ({
    id: row.id, reference: row.refCode, cents: amountInCents(row.demoRiderEarnings?.toString()) ?? 0,
  }));
  const entries = items.slice().sort((a, b) => a.id.localeCompare(b.id)).map(({ id, reference, cents }) => [id, reference, cents]);
  const revision = createHash("sha256").update(JSON.stringify([riderId, destination, entries])).digest("hex");
  return { items, revision, totalCents: items.reduce((total, item) => total + item.cents, 0) };
}

function publicStatus(attempt: Attempt) {
  return { reference: attempt.reference, status: attempt.status, providerId: attempt.providerId, failure: attempt.failure,
    estimatedArrivalAt: attempt.estimatedArrivalAt?.toISOString() ?? null,
    totalCents: attempt.review.totalCents, bookingCount: attempt.review.items.length };
}

export async function readRiderPayoutStatus(db: PrismaClient, riderId: string, reference: string) {
  const [attempt] = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "reference" = ${reference} AND "riderId" = ${riderId}`;
  if (!attempt) throw new PaymentError("Payout not found.", 404);
  return publicStatus(attempt);
}

export async function pendingRiderPayouts(db: PrismaClient, riderIds: string[]) {
  if (!riderIds.length) return new Set<string>();
  const rows = await db.$queryRaw<{ riderId: string }[]>`SELECT "riderId" FROM "XenditTestPayout"
    WHERE "status" = 'PROCESSING' AND "riderId" IN (${Prisma.join(riderIds)})`;
  return new Set(rows.map(row => row.riderId));
}

export async function listRiderPayouts(db: PrismaClient, riderId: string, search: string) {
  const rider = riderId ? Prisma.sql`AND "riderId" = ${riderId}` : Prisma.empty;
  const query = search ? Prisma.sql`AND strpos(lower("review"->>'riderName'), lower(${search})) > 0` : Prisma.empty;
  const attempts = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE true ${rider} ${query}
    ORDER BY ("status" = 'PROCESSING') DESC, "createdAt" DESC, "reference" DESC LIMIT 10`;
  return attempts.map(attempt => ({ ...publicStatus(attempt), riderName: attempt.review.riderName,
    destination: attempt.review.destination, firstBooking: attempt.review.items[0] }));
}

export async function reviewRiderPayout(db: PrismaClient, riderId: string) {
  const [active] = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "riderId" = ${riderId} AND "status" = 'PROCESSING'`;
  const available = Boolean(xenditTestKey());
  if (active) return { ...active.review, method: active.review.method ?? "gcash", options: [], current: publicStatus(active), available };
  const bookingFilter = payoutQueueFilter();
  const rider = await db.user.findFirst({
    where: { id: riderId, role: "RIDER" },
    select: { name: true, bookingsAsRider: {
      where: { ...bookingFilter, currency: "PHP", demoPayoutReference: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: batchLimit + 1, select,
    } },
  });
  if (!rider) throw new PaymentError("Rider not found.", 404);
  if (!rider.bookingsAsRider.length) throw new PaymentError("This rider has no bookings waiting for payout.", 409);
  const destinations = testPayoutDestinations(riderId, rider.name, !isLocalPayoutPreview());
  const [defaultDestination] = destinations;
  if (!defaultDestination) throw new PaymentError("This rider has no Xendit test destination.", 409);
  const bookings = rider.bookingsAsRider.slice(0, batchLimit);
  const options = destinations.map(destination => ({ method: destination.method, ...destination.display,
    revision: describeBatch(riderId, destination, bookings).revision }));
  return { riderName: rider.name, ...describeBatch(riderId, defaultDestination, bookings),
    destination: defaultDestination.display, method: defaultDestination.method, options,
    reference: `XENDIT-TEST-${randomUUID()}`, hasMore: rider.bookingsAsRider.length > batchLimit,
    current: null, available };
}

export async function recordRiderPayout(
  db: PrismaClient,
  riderId: string,
  actor: StaffPayoutActor,
  input: { bookingIds?: unknown; revision?: unknown; reference?: unknown; method?: unknown },
  key: string,
  requestProvider = requestTestPayout,
) {
  const { bookingIds, reference, revision, method = "gcash" } = input;
  if (!isPayoutMethod(method)) throw new PaymentError("Choose a payout method.");
  if (typeof reference !== "string" || !/^XENDIT-TEST-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(reference) ||
      !Array.isArray(bookingIds) || bookingIds.length < 1 || bookingIds.length > batchLimit ||
      !bookingIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 100) ||
      new Set(bookingIds).size !== bookingIds.length || typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)) {
    throw new PaymentError("Open the payout review again before confirming.");
  }
  if (!key.startsWith("xnd_development_")) throw new PaymentError("A Xendit development key is required.", 503);

  const attempt = await db.$transaction(async tx => {
    const [rider] = await tx.$queryRaw<{ name: string }[]>`SELECT "name" FROM "User" WHERE id = ${riderId} AND "role" = 'RIDER' FOR UPDATE`;
    if (!rider) throw new PaymentError("Rider not found.", 404);
    const [saved] = await tx.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "reference" = ${reference}`;
    if (saved) {
      if (saved.riderId !== riderId || (saved.review.method ?? "gcash") !== method || saved.review.revision !== revision) {
        throw new PaymentError("The payout review changed.", 409);
      }
      return saved;
    }
    const [pending] = await tx.$queryRaw<{ reference: string }[]>`SELECT "reference" FROM "XenditTestPayout"
      WHERE "riderId" = ${riderId} AND "status" = 'PROCESSING'`;
    if (pending) throw new PaymentError("This rider already has a payout in progress. Reload to check its status.", 409);
    const hosted = !isLocalPayoutPreview();
    const destination = testPayoutDestination(riderId, rider.name, method, hosted);
    if (!destination) throw new PaymentError("This rider has no Xendit test destination.", 409);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Booking" WHERE id IN (${Prisma.join(bookingIds)}) ORDER BY id FOR UPDATE`);
    const bookings = await tx.booking.findMany({ where: { id: { in: bookingIds } }, select });
    const reviewed = describeBatch(riderId, destination, bookings);
    if (bookings.length !== bookingIds.length || reviewed.revision !== revision || bookings.some(row =>
      row.riderId !== riderId || row.currency !== "PHP" || row.status !== "DELIVERED" || row.paymentStatus !== "PAID" ||
      (hosted && !testReferences.some(prefix => row.paymentReference?.startsWith(prefix))) ||
      !isDemoPayment(row.paymentMethod) || !row.demoRiderEarnings?.gt(0) || row.demoPayoutAt || row.demoPayoutReference
    )) throw new PaymentError("The payout changed. Review the current bookings and total before confirming.", 409);

    const review: Review = { ...reviewed, riderName: rider.name, destination: destination.display, method, reference, hasMore: false };
    const payload = payoutPayload(reference, destination, review.totalCents);
    const [reserved] = await tx.$queryRaw<Attempt[]>`INSERT INTO "XenditTestPayout" ("reference", "riderId", "review", "payload", "actor", "status")
      VALUES (${reference}, ${riderId}, ${JSON.stringify(review)}::jsonb, ${JSON.stringify(payload)}::jsonb, ${JSON.stringify(actor)}::jsonb, 'PROCESSING')
      RETURNING *`;
    await tx.booking.updateMany({ where: { id: { in: bookingIds } }, data: { demoPayoutReference: reference } });
    return reserved;
  });
  return refreshPayout(db, key, attempt, requestProvider);
}

export async function refreshXenditPayouts(db: PrismaClient, key: string, requestProvider = requestTestPayout) {
  const pending = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "status" = 'PROCESSING' AND "providerId" IS NOT NULL`;
  return Promise.allSettled(pending.map(attempt => refreshPayout(db, key, attempt, requestProvider)));
}

async function refreshPayout(db: PrismaClient, key: string, attempt: Attempt, requestProvider: typeof requestTestPayout) {
  if (attempt.status !== "PROCESSING") return publicStatus(attempt);
  const { reference, riderId } = attempt;

  let result: ProviderResult;
  try {
    result = await requestProvider(key, attempt.payload, attempt.providerId);
  } catch (error) {
    if (error instanceof PaymentError) throw error;
    throw new PaymentError("Xendit could not confirm the payout yet. Check status to resume this request.", 503);
  }

  return db.$transaction(async tx => {
    const [current] = await tx.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "reference" = ${reference} FOR UPDATE`;
    if (current.status !== "PROCESSING") return publicStatus(current);
    const where = { demoPayoutReference: reference, demoPayoutAt: null };
    if (result.status === "SUCCEEDED") {
      const completed = await tx.booking.updateMany({ where, data: { demoPayoutAt: new Date() } });
      if (completed.count !== current.review.items.length) throw new PaymentError("The payout needs reconciliation. Check its status before retrying.", 409);
      const events = current.review.items.map(item => demoPayoutEntries(
        { id: item.id, riderId, earnings: new Prisma.Decimal(item.cents).div(100) },
        current.actor, reference, "Xendit Test Mode confirmed rider payout.",
      ));
      await tx.paymentEvent.createMany({ data: events.map(event => event.payment) });
      await tx.adminAudit.createMany({ data: events.map(event => event.audit) });
    } else if (result.status === "FAILED") {
      await tx.booking.updateMany({ where, data: { demoPayoutReference: null } });
    }
    const [updated] = await tx.$queryRaw<Attempt[]>`UPDATE "XenditTestPayout" SET "status" = ${result.status},
      "providerId" = COALESCE(${result.providerId}::text, "providerId"), "failure" = ${result.failure}::text,
      "estimatedArrivalAt" = COALESCE(${result.estimatedArrivalAt}::timestamptz, "estimatedArrivalAt")
      WHERE "reference" = ${reference} RETURNING *`;
    return publicStatus(updated);
  });
}
