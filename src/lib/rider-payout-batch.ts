import { onlineFunding } from "./online-funding";
import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { demoPayoutEntries, type StaffPayoutActor } from "./demo-payments";
import { amountInCents, isDemoPayment } from "./payment-policy";
import { riderPayoutWhere } from "./payment-workspace";
import { PaymentError } from "./payments";
import { readRewardPayoutBookings, rewardPayoutKind } from "./rider-reward-payout";
import { recordRiderPayoutNotice } from "./rider-payout-notification";
import { ONLINE_SHARE_PAID, PARTIAL_PAYOUT_PREFIX, REWARD_SHARE_PAID, payoutReservationAvailable } from "./payout-shares";
import {
  isLocalPayoutPreview, isPayoutMethod, onlineTestPaymentPrefixes, payoutPayload, requestTestPayout, testPayoutDestination, testPayoutDestinations, xenditTestKey,
  type PayoutMethod, type ProviderResult, type TestPayoutPayload,
} from "./xendit-test-payout";

const batchLimit = 100;
const select = {
  id: true, refCode: true, riderId: true, status: true, paymentMethod: true, paymentStatus: true, currency: true,
  demoRiderEarnings: true, rewardDiscount: true, demoPayoutAt: true, demoPayoutReference: true, paymentReference: true,
  paymentEvents: { where: { action: { in: [ONLINE_SHARE_PAID, REWARD_SHARE_PAID] } }, select: { action: true } },
} satisfies Prisma.BookingSelect;
type Booking = Prisma.BookingGetPayload<{ select: typeof select }>;
type PayoutItem = {
  id: string;
  reference: string;
  cents: number;
  settlesBooking?: boolean;
  previousReference?: string | null;
  rewardCents?: number;
};
type PayoutKind = ReturnType<typeof rewardPayoutKind>;
type TestDestination = NonNullable<ReturnType<typeof testPayoutDestination>>;
type Review = ReturnType<typeof describeBatch> & {
  riderName: string;
  destination: TestDestination["display"];
  method?: PayoutMethod;
  kind?: PayoutKind;
  separateShares?: true;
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

export function payoutQueueFilter(): Prisma.BookingWhereInput {
  const where = { ...riderPayoutWhere(), paymentEvents: { none: { action: ONLINE_SHARE_PAID } } };
  if (isLocalPayoutPreview()) return where;
  return {
    ...where, currency: "PHP",
    OR: onlineTestPaymentPrefixes.map(prefix => ({ paymentReference: { startsWith: prefix } })),
  };
}

function onlineItems(bookings: Booking[]): PayoutItem[] {
  return bookings.flatMap(row => {
    const { onlineCents, rewardCents } = onlineFunding(row.demoRiderEarnings, row.rewardDiscount);
    if (!onlineCents || row.paymentEvents.some(event => event.action === ONLINE_SHARE_PAID)) return [];
    return [{
      id: row.id, reference: row.refCode, cents: onlineCents,
      settlesBooking: !rewardCents || row.paymentEvents.some(event => event.action === REWARD_SHARE_PAID),
      previousReference: row.demoPayoutReference,
    }];
  });
}

async function rewardItems(tx: Pick<Prisma.TransactionClient, "$queryRaw">, riderId: string, ids?: string[]) {
  const bookings = await readRewardPayoutBookings(tx, { riderId, ids });
  return bookings.filter(booking =>
    (booking.eligibleForTestPayout || booking.eligibleForOnlineTestPayout) && !booking.rewardPaid &&
    payoutReservationAvailable(booking.demoPayoutReference)
  ).map(booking => ({
    id: booking.id, reference: booking.refCode, cents: booking.cents,
    settlesBooking: booking.paymentMethod === "CASH" || booking.onlineSharePaid ||
      onlineFunding(booking.demoRiderEarnings, booking.rewardDiscount).onlineCents === 0,
    previousReference: booking.demoPayoutReference,
  }));
}

function describeBatch(riderId: string, destination: TestDestination, items: PayoutItem[], kind: PayoutKind) {
  const entries = items.slice().sort((a, b) => a.id.localeCompare(b.id)).map(({ id, reference, cents }) => [id, reference, cents]);
  const revision = createHash("sha256").update(JSON.stringify([riderId, destination, entries, kind])).digest("hex");
  return { items, revision, totalCents: items.reduce((total, item) => total + item.cents, 0) };
}

function publicStatus(attempt: Attempt) {
  return { reference: attempt.reference, status: attempt.status, providerId: attempt.providerId, failure: attempt.failure,
    estimatedArrivalAt: attempt.estimatedArrivalAt?.toISOString() ?? null,
    totalCents: attempt.review.totalCents, bookingCount: attempt.review.items.length };
}

function needsLegacyPayoutCheck(attempt: Attempt) {
  return !attempt.providerId && !attempt.review.separateShares &&
    attempt.review.items.some(item => (item.rewardCents ?? 0) > 0);
}

export async function readRiderPayoutStatus(db: PrismaClient, riderId: string, reference: string) {
  const [attempt] = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "reference" = ${reference} AND "riderId" = ${riderId}`;
  if (!attempt) throw new PaymentError("Payout not found.", 404);
  return publicStatus(attempt);
}

export async function pendingRiderPayouts(db: PrismaClient, riderIds: string[]) {
  if (!riderIds.length) return new Map<string, PayoutKind>();
  const rows = await db.$queryRaw<{ riderId: string; kind: PayoutKind }[]>`SELECT "riderId",
    COALESCE("review"->>'kind', 'online') AS kind FROM "XenditTestPayout"
    WHERE "status" = 'PROCESSING' AND "riderId" IN (${Prisma.join(riderIds)})`;
  return new Map(rows.map(row => [row.riderId, row.kind] as const));
}

export async function listRiderPayouts(db: PrismaClient, riderId: string, search: string, kind: PayoutKind) {
  const rider = riderId ? Prisma.sql`AND "riderId" = ${riderId}` : Prisma.empty;
  const query = search ? Prisma.sql`AND strpos(lower("review"->>'riderName'), lower(${search})) > 0` : Prisma.empty;
  const attempts = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout"
    WHERE COALESCE("review"->>'kind', 'online') = ${kind} ${rider} ${query}
    ORDER BY ("status" = 'PROCESSING') DESC, "createdAt" DESC, "reference" DESC LIMIT 10`;
  return attempts.map(attempt => ({ ...publicStatus(attempt), riderName: attempt.review.riderName,
    destination: attempt.review.destination, firstBooking: attempt.review.items[0], kind: attempt.review.kind ?? "online",
    separateShares: Boolean(attempt.review.separateShares) }));
}

export async function reviewRiderPayout(db: PrismaClient, riderId: string, kind: PayoutKind = "online", bookingId?: string) {
  const [active] = await db.$queryRaw<Attempt[]>`SELECT * FROM "XenditTestPayout" WHERE "riderId" = ${riderId} AND "status" = 'PROCESSING'`;
  const available = Boolean(xenditTestKey());
  if (active) {
    if ((active.review.kind ?? "online") !== kind || (bookingId && !active.review.items.some(item => item.id === bookingId))) {
      throw new PaymentError("This rider already has another payout in progress.", 409);
    }
    return { ...active.review, method: active.review.method ?? "gcash", options: [], current: publicStatus(active),
      available, retryBlocked: needsLegacyPayoutCheck(active) };
  }
  const bookingFilter = payoutQueueFilter();
  const rider = await db.user.findFirst({
    where: { id: riderId, role: "RIDER" },
    select: { name: true, bookingsAsRider: {
      where: kind === "reward" ? { id: { in: [] } } : { AND: [
        bookingFilter, { currency: "PHP", demoRiderEarnings: { gt: db.booking.fields.rewardDiscount } },
        { OR: [{ demoPayoutReference: null }, { demoPayoutReference: { startsWith: PARTIAL_PAYOUT_PREFIX } }] },
      ] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: batchLimit + 1, select,
    } },
  });
  if (!rider) throw new PaymentError("Rider not found.", 404);
  const items = kind === "reward" ? await rewardItems(db, riderId, bookingId ? [bookingId] : undefined) : onlineItems(rider.bookingsAsRider);
  if (!items.length) throw new PaymentError("This rider has no bookings waiting for payout.", 409);
  const destinations = testPayoutDestinations(riderId, rider.name, !isLocalPayoutPreview());
  const [defaultDestination] = destinations;
  if (!defaultDestination) throw new PaymentError("This rider has no Xendit test destination.", 409);
  const batch = items.slice(0, batchLimit);
  const options = destinations.map(destination => ({ method: destination.method, ...destination.display,
    revision: describeBatch(riderId, destination, batch, kind).revision }));
  return { riderName: rider.name, ...describeBatch(riderId, defaultDestination, batch, kind), separateShares: true,
    destination: defaultDestination.display, method: defaultDestination.method, options,
    reference: `XENDIT-TEST-${randomUUID()}`, hasMore: items.length > batchLimit,
    current: null, available };
}

export async function recordRiderPayout(
  db: PrismaClient,
  riderId: string,
  actor: StaffPayoutActor,
  input: { bookingIds?: unknown; revision?: unknown; reference?: unknown; method?: unknown; kind?: unknown },
  key: string,
  requestProvider = requestTestPayout,
) {
  const { bookingIds, reference, revision, method = "gcash" } = input;
  const kind = rewardPayoutKind(input.kind);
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
      if (saved.riderId !== riderId || (saved.review.method ?? "gcash") !== method || saved.review.revision !== revision ||
          (saved.review.kind ?? "online") !== kind) {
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
    let items: PayoutItem[];
    if (kind === "reward") {
      items = await rewardItems(tx, riderId, bookingIds);
    } else {
      const bookings = await tx.booking.findMany({ where: { id: { in: bookingIds } }, select });
      items = onlineItems(bookings.filter(row =>
        row.riderId === riderId && row.currency === "PHP" && row.status === "DELIVERED" && row.paymentStatus === "PAID" &&
        (!hosted || onlineTestPaymentPrefixes.some(prefix => row.paymentReference?.startsWith(prefix))) &&
        isDemoPayment(row.paymentMethod) && row.demoRiderEarnings?.gt(0) && !row.demoPayoutAt && payoutReservationAvailable(row.demoPayoutReference)
      ));
    }
    const reviewed = describeBatch(riderId, destination, items, kind);
    if (items.length !== bookingIds.length || reviewed.revision !== revision) {
      throw new PaymentError("The payout changed. Review the current bookings and total before confirming.", 409);
    }

    const review: Review = { ...reviewed, riderName: rider.name, destination: destination.display, method, kind, reference, hasMore: false, separateShares: true };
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
  if (needsLegacyPayoutCheck(attempt)) {
    throw new PaymentError("Check the earlier combined payout in Xendit before sending another payout.", 409);
  }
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
      const confirmedAt = new Date();
      const completeIds = current.review.items.filter(item => item.settlesBooking !== false).map(item => item.id);
      const partialIds = current.review.items.filter(item => item.settlesBooking === false).map(item => item.id);
      const completed = completeIds.length ? await tx.booking.updateMany({
        where: { ...where, id: { in: completeIds } }, data: { demoPayoutAt: confirmedAt },
      }) : { count: 0 };
      const partial = partialIds.length ? await tx.booking.updateMany({
        where: { ...where, id: { in: partialIds } }, data: { demoPayoutReference: PARTIAL_PAYOUT_PREFIX + reference },
      }) : { count: 0 };
      if (completed.count + partial.count !== current.review.items.length) {
        throw new PaymentError("The payout needs reconciliation. Check its status before retrying.", 409);
      }
      const shareAction = current.review.kind === "reward" ? REWARD_SHARE_PAID : ONLINE_SHARE_PAID;
      const events = current.review.items.map(item => demoPayoutEntries(
        { id: item.id, riderId, earnings: new Prisma.Decimal(item.cents).div(100) },
        current.actor, reference, current.review.kind === "reward"
          ? "Xendit Test Mode confirmed a reward credit payout." : "Xendit Test Mode confirmed rider payout.",
      ));
      await tx.paymentEvent.createMany({ data: events.map(({ payment }) =>
        current.review.separateShares ? { ...payment, action: shareAction } : payment) });
      await tx.adminAudit.createMany({ data: events.map(({ audit }) =>
        current.review.separateShares ? { ...audit, action: shareAction } : audit) });
      await recordRiderPayoutNotice(tx, {
        reference, riderId, bookingId: current.review.items[0].id, bookingCount: current.review.items.length,
        kind: current.review.kind ?? "online", totalCents: current.review.totalCents, confirmedAt,
      });
    } else if (result.status === "FAILED") {
      for (const item of current.review.items) {
        await tx.booking.updateMany({
          where: { ...where, id: item.id }, data: { demoPayoutReference: item.previousReference ?? null },
        });
      }
    }
    const [updated] = await tx.$queryRaw<Attempt[]>`UPDATE "XenditTestPayout" SET "status" = ${result.status},
      "providerId" = COALESCE(${result.providerId}::text, "providerId"), "failure" = ${result.failure}::text,
      "estimatedArrivalAt" = COALESCE(${result.estimatedArrivalAt}::timestamptz, "estimatedArrivalAt")
      WHERE "reference" = ${reference} RETURNING *`;
    return publicStatus(updated);
  });
}
