const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { Prisma } = require("@prisma/client");

const loaded = new Map();
function load(file) {
  if (loaded.has(file)) return loaded.get(file);
  const exports = {};
  loaded.set(file, exports);
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("exports", "require", code)(exports, name => {
    if (["./receipt-email", "./booking-transaction"].includes(name)) return {};
    return name.startsWith("./") ? load(path.resolve(path.dirname(file), name + ".ts")) : require(name);
  });
  return exports;
}

const { reviewRiderPayout, recordRiderPayout, refreshXenditPayouts } = load(require.resolve("../src/lib/rider-payout-batch.ts"));
const { ONLINE_SHARE_PAID, REWARD_SHARE_PAID } = load(require.resolve("../src/lib/payout-shares.ts"));
const actor = { uid: "staff", name: "Test Admin", role: "ADMIN" };
const developmentKey = "xnd_development_mock";

function setup() {
  const riderId = "rider";
  const name = "Renato Alonzo";
  const bookings = [
    ["mixed", "73.00", "60.00"],
    ["reward-only", "58.40", "60.00"],
    ["online-only", "58.40", "0.00"],
  ].map(([id, net, discount]) => ({
    id, refCode: id, riderId, riderName: name, currency: "PHP", paymentMethod: "DEMO_BANK",
    paymentStatus: "PAID", paymentReference: "TEST-" + id, status: "DELIVERED",
    demoRiderEarnings: new Prisma.Decimal(net), rewardDiscount: new Prisma.Decimal(discount),
    type: "RIDE", demoPayoutAt: null, demoPayoutReference: null,
  }));
  const events = [];
  const attempts = new Map();
  const notifications = [];
  const transfers = [];
  const bookingRows = rows => rows.map(row => ({ ...row, paymentEvents: events.filter(e => e.bookingId === row.id) }));
  const db = {
    $transaction: fn => fn(db),
    $queryRaw(first, ...values) {
      const sql = (first.strings ?? first).join("?");
      if (sql.includes('INSERT INTO "XenditTestPayout"')) {
        const [reference, riderId, review, payload, actor] = values;
        const attempt = { reference, riderId, review: JSON.parse(review), payload: JSON.parse(payload),
          actor: JSON.parse(actor), status: "PROCESSING" };
        attempts.set(reference, attempt);
        return [attempt];
      }
      if (sql.includes('UPDATE "XenditTestPayout"')) {
        const [status, providerId, failure, estimatedArrivalAt, reference] = values;
        return [Object.assign(attempts.get(reference), { status, providerId, failure, estimatedArrivalAt })];
      }
      if (sql.includes('FROM "XenditTestPayout"')) {
        if (sql.includes('"status" = \'PROCESSING\'')) {
          return [...attempts.values()].filter(a => a.riderId === riderId && a.status === "PROCESSING");
        }
        return attempts.has(values[0]) ? [attempts.get(values[0])] : [];
      }
      if (sql.includes('LEFT JOIN "XenditTestPayout"')) {
        const ids = values.find(value => value?.sql?.includes("b.id IN"));
        return bookingRows(bookings).filter(row => row.rewardDiscount.gt(0) && (!ids || ids.values.includes(row.id)))
          .map(row => ({ ...row, onlineSharePaid: row.paymentEvents.some(e => e.action === ONLINE_SHARE_PAID),
            rewardSharePaid: row.paymentEvents.some(e => e.action === REWARD_SHARE_PAID) }));
      }
      if (sql.includes('FROM "User"')) return [{ name }];
      if (sql.includes('FROM "Booking"') && sql.includes("FOR UPDATE")) return [];
      throw Error(sql);
    },
    user: { findFirst: () => ({ name, bookingsAsRider: bookingRows(bookings.filter(row => !row.demoPayoutAt &&
      row.demoRiderEarnings.gt(row.rewardDiscount))) }) },
    booking: {
      fields: { rewardDiscount: {} },
      findMany: ({ where }) => bookingRows(bookings.filter(row => where.id.in.includes(row.id))),
      findUniqueOrThrow: ({ where }) => bookings.find(row => row.id === where.id),
      updateMany: ({ where, data }) => {
        const rows = bookings.filter(row => (!where.id || (where.id.in ? where.id.in.includes(row.id) : where.id === row.id)) &&
          (!("demoPayoutReference" in where) || where.demoPayoutReference === row.demoPayoutReference));
        rows.forEach(row => Object.assign(row, data));
        return { count: rows.length };
      },
    },
    paymentEvent: { createMany: ({ data }) => events.push(...data) },
    adminAudit: { createMany: () => {} },
    customerNotification: { createMany: ({ data }) => notifications.push(...data) },
  };
  const review = (kind, bookingId) => reviewRiderPayout(db, riderId, kind, bookingId);
  const send = (kind, quote, status = "SUCCEEDED") => recordRiderPayout(db, riderId, actor, {
    kind, bookingIds: quote.items.map(row => row.id), revision: quote.revision, reference: quote.reference,
  }, developmentKey, async (_, payload) => {
    transfers.push([payload.reference_id, payload.payout_details.destination_amount]);
    return { status, providerId: "mock-" + transfers.length, failure: null, estimatedArrivalAt: null };
  });
  const confirmPending = () => refreshXenditPayouts(db, developmentKey, async (_, __, providerId) => ({
    status: "SUCCEEDED", providerId, failure: null, estimatedArrivalAt: null,
  }));
  return { review, send, confirmPending, bookings, events, transfers, notifications };
}

test("reward payouts send each displayed credit and keep the remaining online balance separate", async () => {
  const fixture = setup();
  const fullReward = await fixture.review("reward", "reward-only");
  assert.equal(fullReward.totalCents, 5840);
  await fixture.send("reward", fullReward);
  assert(fixture.bookings[1].demoPayoutAt);
  const reward = await fixture.review("reward", "mixed");
  assert.equal(reward.totalCents, 6000);
  await fixture.send("reward", reward);
  await fixture.send("reward", reward);
  assert.equal(fixture.bookings[0].demoPayoutAt, null);
  await assert.rejects(fixture.review("reward", "mixed"), /no bookings/);
  const online = await fixture.review("online");
  assert.equal(online.totalCents, 7140);
  await fixture.send("online", online);
  assert(fixture.bookings[0].demoPayoutAt);
  assert.deepEqual(fixture.transfers.map(([, cents]) => cents), [5840, 6000, 7140]);
  assert.equal(new Set(fixture.transfers.map(([reference]) => reference)).size, 3);
  assert.deepEqual(fixture.events.filter(event => event.bookingId === "mixed")
    .map(event => [event.action, Number(event.amount)]), [[REWARD_SHARE_PAID, 60], [ONLINE_SHARE_PAID, 13]]);
  assert.deepEqual(fixture.notifications.map(note => note.sourceId), [
    "rider:reward-payout:" + fullReward.reference,
    "rider:reward-payout:" + reward.reference,
    "rider:online-payout:" + online.reference,
  ]);
  assert.match(fixture.notifications[0].body, /₱58\.40/);
  assert.match(fixture.notifications[1].body, /₱60\.00/);
  assert.match(fixture.notifications[2].body, /2 bookings · Xendit confirmed your ₱71\.40/);
});

test("a failed reward payment after the online share preserves the online receipt and permits a new review", async () => {
  const fixture = setup();
  await fixture.send("online", await fixture.review("online"));
  const partial = fixture.bookings[0].demoPayoutReference;
  assert.match(partial, /^PARTIAL-XENDIT-TEST-/);
  const failedReview = await fixture.review("reward", "mixed");
  await fixture.send("reward", failedReview, "FAILED");
  assert.equal(fixture.notifications.length, 1);
  assert.equal(fixture.bookings[0].demoPayoutReference, partial);
  assert.equal(fixture.bookings[0].demoPayoutAt, null);
  const reward = await fixture.review("reward", "mixed");
  await fixture.send("reward", reward);
  assert(fixture.bookings[0].demoPayoutAt);
  assert.deepEqual(fixture.transfers.map(([, cents]) => cents), [7140, 6000, 6000]);
});

test("the rider gets one notification when a pending test payout succeeds", async () => {
  const fixture = setup();
  const quote = await fixture.review("online");
  await fixture.send("online", quote, "PROCESSING");
  assert.equal(fixture.notifications.length, 0);
  const [result] = await fixture.confirmPending();
  assert.equal(result.status, "fulfilled");
  assert.equal(result.value.status, "SUCCEEDED");
  await fixture.confirmPending();
  await fixture.send("online", quote);
  assert.equal(fixture.notifications.length, 1);
  assert.equal(fixture.notifications[0].customerId, "rider");
});
