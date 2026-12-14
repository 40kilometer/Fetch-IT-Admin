import { onlineFunding } from "@/lib/online-funding";
import Link from "next/link";
import { Prisma } from "@prisma/client";
import { PayRiderButton, RefreshRiderPaymentViews } from "@/components/pay-rider-button";
import { PageHeader, Pager } from "@/components/admin-ui";
import { RiderFeeActivity, RiderFeeQueue } from "@/components/rider-fee-workspace";
import { RiderRewardCredits } from "@/components/rider-reward-credits";
import { PaymentSearch, PaymentTabs } from "@/components/payment-workspace";
import { queryLink, queryValue, type SearchParams } from "@/lib/admin-ui";
import { db } from "@/lib/db";
import { PAGE_SIZE, pageNumber } from "@/lib/operations";
import { listRiderPayouts, payoutQueueFilter, pendingRiderPayouts } from "@/lib/rider-payout-batch";
import { readRewardPayoutBookings } from "@/lib/rider-reward-payout";
import {
  paymentAmount, paymentDate, paymentRecordsPath, payoutArrival, riderFeeBalanceModes, riderPaymentsPath, riderPaymentViews,
  type RiderFeeBalanceMode, type RiderPaymentView,
} from "@/lib/payment-workspace";
import { requireStaffPage } from "@/lib/staff-access";
import { xenditTestKey } from "@/lib/xendit-test-payout";

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireStaffPage("finance");
  const query = await searchParams;
  const requestedView = queryValue(query, "view");
  const view: RiderPaymentView = requestedView === "needs-payment" ? "rider-fees"
    : riderPaymentViews.find(([value]) => value === requestedView)?.[0] ?? "to-pay";
  const q = queryValue(query, "q").trim().slice(0, 100);
  const showRewards = view === "reward-credits";
  const riderId = queryValue(query, "rider").slice(0, 100);
  const currentPage = pageNumber(queryValue(query, "page"));
  const balanceMode: RiderFeeBalanceMode = queryValue(query, "balance") === "actual" ? "actual" : "test";
  const href = (selectedView: RiderPaymentView, search = q, rider = "", page = 1) =>
    queryLink(riderPaymentsPath, { view: selectedView, q: search, rider, balance: selectedView === "rider-fees" ? balanceMode : "" }, page);
  const showFees = view === "rider-fees";
  const bookingFilter = payoutQueueFilter();
  const backHref = href(view);
  const detailPageHref = (next: number) => href(view, q, riderId, next);
  const riderHref = (id: string) => href(view, q, id);
  const queuePageHref = (next: number) => href(view, q, "", next);
  const riderWhere: Prisma.UserWhereInput = { role: "RIDER", ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) };

  return <div className="payment-workspace">
    <PageHeader title="Rider payments"><Link className="btn" href={paymentRecordsPath}>View payment records</Link></PageHeader>
    <PaymentTabs label="Rider payment queues" items={riderPaymentViews.map(([value, label]) => ({
      label, href: href(value), current: view === value,
    }))} />
    <div className="card payment-toolbar">
      {showFees && <PaymentTabs compact label="Fee balance mode" items={riderFeeBalanceModes.map(([balance, label]) => ({
        label, href: queryLink(riderPaymentsPath, { view, q, rider: riderId, balance }, 1), current: balance === balanceMode,
      }))} />}
      {!riderId && <PaymentSearch action={riderPaymentsPath} values={showFees ? { view, balance: balanceMode } : { view }} query={q} label="Search riders"
        placeholder="Rider name" clearHref={href(view, "")} />}
      <div className="payment-guidance">
        <p>{showRewards ? "Online reward credits are included in the same payout as the online fare."
          : showFees ? "Cash booking fees are due 48 hours after the job starts, with a 24-hour grace period."
          : "Review online booking earnings and eligible reward credits for test payouts."}</p>
        <p className="muted small">{showRewards ? "Xendit Test Mode payouts are available for test bookings."
          : showFees ? (balanceMode === "test"
          ? "Test Mode applies confirmed Xendit test payments to the displayed balance."
          : "Actual balances reflect recorded remittances.")
          : xenditTestKey() ? "Xendit Test Mode uses sample destinations for completed test bookings."
            : "Configure a Xendit development key to send test payouts."}</p>
      </div>
    </div>
    {showRewards ? (
      <RiderRewardCredits search={q} riderId={riderId} currentPage={currentPage}
        pageHref={detailPageHref} backHref={backHref} />
    ) : showFees ? (
      riderId ? <RiderFeeActivity riderId={riderId} mode={balanceMode} currentPage={currentPage} backHref={backHref} pageHref={detailPageHref} />
        : <RiderFeeQueue search={q} mode={balanceMode} currentPage={currentPage} riderHref={riderHref} pageHref={queuePageHref} />
    ) : (
      riderId ? <RiderBookings riderId={riderId} bookingFilter={bookingFilter}
        currentPage={currentPage} backHref={backHref} pageHref={detailPageHref} />
        : <RiderQueue riderWhere={riderWhere} search={q} bookingFilter={bookingFilter}
          currentPage={currentPage} riderHref={riderHref} rewardHref={id => href("reward-credits", q, id)}
          pageHref={queuePageHref} />
    )}
    {showFees && <RefreshRiderPaymentViews />}
    {view === "to-pay" && <PayoutActivity riderId={riderId} search={q} />}
  </div>;
}

async function PayoutActivity({ riderId, search }: { riderId: string; search: string }) {
  const payouts = await listRiderPayouts(db, riderId, search);
  if (!payouts.length) return null;

  return <section className="rider-payout-activity" aria-labelledby="payout-activity-title">
    <h2 id="payout-activity-title">Payout activity</h2>
    {payouts.some(payout => payout.status === "PROCESSING") && <RefreshRiderPaymentViews checkProvider />}
    <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Rider</th><th scope="col">Amount</th><th scope="col">Method</th><th scope="col">Status</th>
        <th scope="col">Estimated arrival</th><th scope="col">Booking</th></tr></thead>
      <tbody>{payouts.map(payout => {
        const paid = payout.status === "SUCCEEDED";
        const pending = payout.status === "PROCESSING";
        return <tr key={payout.reference}>
          <td data-label="Rider">{payout.riderName}</td>
          <td data-label="Amount"><strong className="payment-amount">{paymentAmount(payout.totalCents / 100)}</strong></td>
          <td data-label="Method">{payout.destination.channel}</td>
          <td data-label="Status"><span className={`badge badge-${paid ? "green" : pending ? "amber" : "red"}`}>{paid ? "Paid" : pending ? "Pending" : "Failed"}</span></td>
          <td data-label="Estimated arrival">{pending && payout.estimatedArrivalAt
            ? <time dateTime={payout.estimatedArrivalAt}>{payoutArrival(payout.estimatedArrivalAt)}</time>
            : pending ? "Waiting for Xendit" : "—"}</td>
          <td data-label="Booking"><Link className="text-link" href={`/dashboard/bookings/${payout.firstBooking.id}`}>{payout.firstBooking.reference}</Link>
            {payout.bookingCount > 1 && <span className="muted small payment-subline">{payout.bookingCount} bookings</span>}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </section>;
}

function RiderQueueStatus({ pending }: { pending: boolean }) {
  return <span className={`badge badge-${pending ? "amber" : "blue"}`}>{pending ? "Pending" : "Ready to pay"}</span>;
}

async function RiderQueue({ riderWhere, search, bookingFilter, currentPage, riderHref, rewardHref, pageHref }: {
  riderWhere: Prisma.UserWhereInput;
  search: string;
  bookingFilter: Prisma.BookingWhereInput;
  currentPage: number;
  riderHref: (id: string) => string;
  rewardHref: (id: string) => string;
  pageHref: (page: number) => string;
}) {
  const [onlineAmounts, rewardBookings, vouchers] = await db.$transaction(async tx => Promise.all([
    tx.booking.groupBy({
      by: ["riderId"],
      where: { AND: [bookingFilter, { rider: riderWhere }] },
      _count: { _all: true }, _sum: { demoRiderEarnings: true },
    }),
    readRewardPayoutBookings(tx, { search }),
    tx.booking.findMany({
      where: { AND: [bookingFilter, { rider: riderWhere, rewardDiscount: { gt: 0 } }] },
      select: { riderId: true, rewardDiscount: true, demoRiderEarnings: true },
    }),
  ]), { isolationLevel: "RepeatableRead" });
  const includedCredits = new Map<string, number>();
  for (const row of vouchers) {
    if (!row.riderId) continue;
    const { rewardCents } = onlineFunding(row.demoRiderEarnings, row.rewardDiscount);
    includedCredits.set(row.riderId, (includedCredits.get(row.riderId) ?? 0) + rewardCents);
  }
  const onlineByRider = new Map(onlineAmounts.flatMap(row => row.riderId ? [[row.riderId, row] as const] : []));
  const rewardsByRider = new Map<string, { count: number; cents: number; pending: boolean }>();
  for (const booking of rewardBookings) {
    if (!booking.eligibleForTestPayout || booking.demoPayoutAt) continue;
    const total = rewardsByRider.get(booking.riderId) ?? { count: 0, cents: 0, pending: false };
    total.count += 1;
    total.cents += booking.cents;
    total.pending ||= Boolean(booking.demoPayoutReference);
    rewardsByRider.set(booking.riderId, total);
  }
  const riderIds = [...new Set([...onlineByRider.keys(), ...rewardsByRider.keys()])];
  const total = riderIds.length;
  const bookingCount = onlineAmounts.reduce((sum, row) => sum + row._count._all, 0)
    + [...rewardsByRider.values()].reduce((sum, row) => sum + row.count, 0);
  const amountOwed = onlineAmounts.reduce((sum, row) => sum.add(row._sum.demoRiderEarnings ?? 0), new Prisma.Decimal(0))
    .add(new Prisma.Decimal([...rewardsByRider.values()].reduce((sum, row) => sum + row.cents, 0)).div(100));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const riders = total ? await db.user.findMany({
    where: { id: { in: riderIds } }, select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }], take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE,
  }) : [];
  const pendingRiders = await pendingRiderPayouts(db, riders.map(rider => rider.id));

  return <>
    <dl className="payment-summary" aria-label="Queue totals">
      <div><dt>Riders</dt><dd>{total.toLocaleString("en-PH")}</dd></div>
      <div><dt>Bookings awaiting payout</dt><dd>{bookingCount.toLocaleString("en-PH")}</dd></div>
      <div><dt>Owed to riders</dt><dd>{paymentAmount(amountOwed)}</dd></div>
    </dl>
    {riders.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Rider</th><th scope="col">Status</th><th scope="col">Bookings</th>
        <th scope="col">Owed to rider</th><th scope="col">Action</th></tr></thead>
      <tbody>{riders.map(rider => {
        const included = includedCredits.get(rider.id) ?? 0;
        const online = onlineByRider.get(rider.id);
        const reward = rewardsByRider.get(rider.id);
        const pending = pendingRiders.has(rider.id);
        const total = new Prisma.Decimal(online?._sum.demoRiderEarnings ?? 0).add(new Prisma.Decimal(reward?.cents ?? 0).div(100));
        return <tr key={rider.id}><td data-label="Rider"><strong>{rider.name}</strong></td>
          <td data-label="Status"><RiderQueueStatus pending={pending} /></td>
          <td data-label="Bookings">{(online?._count._all ?? 0) + (reward?.count ?? 0)}</td>
          <td data-label="Owed to rider"><strong className="payment-amount">{paymentAmount(total)}</strong>
            {online && <span className="muted small payment-subline">Online · {paymentAmount(new Prisma.Decimal(online._sum.demoRiderEarnings ?? 0).minus(included / 100))}</span>}
            {included > 0 && <span className="muted small payment-subline">Reward credits · {paymentAmount(included / 100)}</span>}
            {reward && <span className="muted small payment-subline">Cash job credits · {paymentAmount(reward.cents / 100)}</span>}
          </td>
          <td data-label="Action">
            {online && <div className="row-actions">
              {!reward?.pending && <PayRiderButton riderId={rider.id} riderName={rider.name} pending={pending} />}
              <Link className="text-link" href={riderHref(rider.id)} aria-label={`View bookings for ${rider.name}`}>View bookings</Link>
            </div>}
            {included > 0 && !reward && <Link className="text-link" href={rewardHref(rider.id)}>View reward bookings</Link>}
            {reward && <div className="row-actions">
              {(!pending || reward.pending) && <PayRiderButton riderId={rider.id} riderName={rider.name} pending={reward.pending} kind="reward" />}
              <Link className="text-link" href={rewardHref(rider.id)}>View reward bookings</Link>
            </div>}
          </td>
        </tr>;
      })}</tbody>
    </table></div> : <p className="card empty-state">No online or reward payouts are waiting for this search.</p>}
    <Pager page={page} pages={pages} total={total} noun="riders" href={pageHref} />
  </>;
}

async function RiderBookings({ riderId, bookingFilter, currentPage, backHref, pageHref }: {
  riderId: string;
  bookingFilter: Prisma.BookingWhereInput;
  currentPage: number;
  backHref: string;
  pageHref: (page: number) => string;
}) {
  const where: Prisma.BookingWhereInput = { AND: [bookingFilter, { riderId, rider: { role: "RIDER" } }] };
  const [rider, total, pendingRiders] = await Promise.all([
    db.user.findFirst({ where: { id: riderId, role: "RIDER" }, select: { name: true } }),
    db.booking.count({ where }),
    pendingRiderPayouts(db, [riderId]),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const bookings = total ? await db.booking.findMany({
    where, take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE, orderBy: [{ deliveredAt: "desc" }, { id: "desc" }],
    select: {
      id: true, refCode: true, demoRiderEarnings: true, rewardDiscount: true, deliveredAt: true, createdAt: true,
      customer: { select: { name: true } },
    },
  }) : [];

  return <section aria-labelledby="rider-payment-bookings">
    <Link className="back-link" href={backHref}>← Back to riders</Link>
    <div className="page-heading"><h2 id="rider-payment-bookings">{rider?.name ?? "Rider bookings"}</h2>
      {rider && total > 0 && <div className="row-actions">
        <RiderQueueStatus pending={pendingRiders.has(riderId)} />
        <PayRiderButton riderId={riderId} riderName={rider.name} pending={pendingRiders.has(riderId)} />
      </div>}</div>
    {bookings.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Completed</th><th scope="col">Booking</th><th scope="col">Customer</th>
        <th scope="col">Rider earnings</th><th scope="col">Action</th></tr></thead>
      <tbody>{bookings.map(booking => {
        const split = onlineFunding(booking.demoRiderEarnings, booking.rewardDiscount);
        const date = booking.deliveredAt ?? booking.createdAt;
        return <tr key={booking.id}>
          <td data-label={booking.deliveredAt ? "Completed" : "Booking date"}><div><time dateTime={date.toISOString()}>{paymentDate(date)}</time>
            {!booking.deliveredAt && <span className="muted small payment-subline">Booking date</span>}</div></td>
          <td data-label="Booking"><Link className="text-link" href={`/dashboard/bookings/${booking.id}`}>{booking.refCode}</Link></td>
          <td data-label="Customer">{booking.customer.name}</td>
          <td data-label="Rider earnings"><strong className="payment-amount">{paymentAmount(booking.demoRiderEarnings ?? 0)}</strong>
            {split.rewardCents > 0 && <span className="payment-subline muted small">Online {paymentAmount(split.onlineCents / 100)} · Reward credits {paymentAmount(split.rewardCents / 100)}</span>}</td>
          <td data-label="Action"><Link className="text-link" href={`/dashboard/bookings/${booking.id}?tab=payout`}>Open payout record</Link></td>
        </tr>;
      })}</tbody>
    </table></div> : <p className="card empty-state">{rider ? "No bookings for this rider in this queue." : "Rider not found."}</p>}
    <Pager page={page} pages={pages} total={total} noun="bookings" href={pageHref} />
  </section>;
}
