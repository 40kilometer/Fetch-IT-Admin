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
import { comparePayoutRows, parsePayoutSort, payoutSortOptions, type PayoutSort } from "@/lib/payout-sort";
import { listRiderPayouts, payoutQueueFilter, pendingRiderPayouts } from "@/lib/rider-payout-batch";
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
  const sort = parsePayoutSort(queryValue(query, "sort"));
  const balanceMode: RiderFeeBalanceMode = queryValue(query, "balance") === "actual" ? "actual" : "test";
  const href = (selectedView: RiderPaymentView, search = q, rider = "", page = 1) =>
    queryLink(riderPaymentsPath, { view: selectedView, q: search, rider,
      sort: selectedView === "rider-fees" || sort === "recent" ? "" : sort,
      balance: selectedView === "rider-fees" ? balanceMode : "",
    }, page);
  const showFees = view === "rider-fees";
  const bookingFilter: Prisma.BookingWhereInput = {
    AND: [payoutQueueFilter(), { demoRiderEarnings: { gt: db.booking.fields.rewardDiscount } }],
  };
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
        placeholder="Rider name" clearHref={href(view, "")} sort={showFees ? undefined : { value: sort, options: payoutSortOptions }} />}
      <div className="payment-guidance">
        <p>{showRewards ? "See the rider earnings covered by discount vouchers and free standard rides."
          : showFees ? "Cash booking fees are due 48 hours after the job starts, with a 24-hour grace period."
          : "Amounts here are the rider earnings remaining after reward credits."}</p>
        <p className="muted small">{showRewards ? "Each test payout sends the reward credit shown for that booking."
          : showFees ? (balanceMode === "test"
          ? "Test Mode applies confirmed Xendit test payments to the displayed balance."
          : "Actual balances reflect recorded remittances.")
          : xenditTestKey() ? "Send reward credits from the Reward credits tab."
            : "Configure a Xendit development key to send test payouts."}</p>
      </div>
    </div>
    {showRewards ? (
      <RiderRewardCredits search={q} riderId={riderId} sort={sort} currentPage={currentPage}
        pageHref={detailPageHref} backHref={backHref} />
    ) : showFees ? (
      riderId ? <RiderFeeActivity riderId={riderId} mode={balanceMode} currentPage={currentPage} backHref={backHref} pageHref={detailPageHref} />
        : <RiderFeeQueue search={q} mode={balanceMode} currentPage={currentPage} riderHref={riderHref} pageHref={queuePageHref} />
    ) : (
      riderId ? <RiderBookings riderId={riderId} bookingFilter={bookingFilter}
        currentPage={currentPage} backHref={backHref} pageHref={detailPageHref} />
        : <RiderQueue riderWhere={riderWhere} bookingFilter={bookingFilter} sort={sort}
          currentPage={currentPage} riderHref={riderHref} pageHref={queuePageHref} />
    )}
    {showFees && <RefreshRiderPaymentViews />}
    {!showFees && <PayoutActivity riderId={riderId} search={q} kind={showRewards ? "reward" : "online"} />}
  </div>;
}

async function PayoutActivity({ riderId, search, kind }: { riderId: string; search: string; kind: "online" | "reward" }) {
  const payouts = await listRiderPayouts(db, riderId, search, kind);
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
          <td data-label="Amount"><strong className="payment-amount">{paymentAmount(payout.totalCents / 100)}</strong>
            <span className="muted small payment-subline">{payout.kind === "reward" ? "Reward credits"
              : payout.separateShares ? "Remaining earnings" : "Online payout"}</span></td>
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

async function RiderQueue({ riderWhere, bookingFilter, sort, currentPage, riderHref, pageHref }: {
  riderWhere: Prisma.UserWhereInput;
  bookingFilter: Prisma.BookingWhereInput;
  sort: PayoutSort;
  currentPage: number;
  riderHref: (id: string) => string;
  pageHref: (page: number) => string;
}) {
  const [onlineAmounts, vouchers] = await db.$transaction(async tx => Promise.all([
    tx.booking.groupBy({
      by: ["riderId"],
      where: { AND: [bookingFilter, { rider: riderWhere }] },
      _count: { _all: true }, _sum: { demoRiderEarnings: true }, _max: { deliveredAt: true, createdAt: true },
    }),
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
  const entries = onlineAmounts.flatMap(row => {
    if (!row.riderId) return [];
    const remaining = new Prisma.Decimal(row._sum.demoRiderEarnings ?? 0)
      .minus(new Prisma.Decimal(includedCredits.get(row.riderId) ?? 0).div(100));
    return [{ id: row.riderId, count: row._count._all, remaining, cents: remaining.mul(100).toNumber(),
      time: (row._max.deliveredAt ?? row._max.createdAt)?.getTime() ?? 0 }];
  });
  entries.sort((a, b) => comparePayoutRows(sort, a, b));
  const total = entries.length;
  const bookingCount = entries.reduce((sum, row) => sum + row.count, 0);
  const amountOwed = entries.reduce((sum, row) => sum.add(row.remaining), new Prisma.Decimal(0));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const visible = entries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const riderIds = visible.map(row => row.id);
  const [riders, pendingRiders] = await Promise.all([
    riderIds.length ? db.user.findMany({ where: { id: { in: riderIds } }, select: { id: true, name: true } }) : [],
    pendingRiderPayouts(db, riderIds),
  ]);
  const names = new Map(riders.map(rider => [rider.id, rider.name]));

  return <>
    <dl className="payment-summary" aria-label="Queue totals">
      <div><dt>Riders</dt><dd>{total.toLocaleString("en-PH")}</dd></div>
      <div><dt>Bookings awaiting payout</dt><dd>{bookingCount.toLocaleString("en-PH")}</dd></div>
      <div><dt>Remaining after rewards</dt><dd>{paymentAmount(amountOwed)}</dd></div>
    </dl>
    {visible.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Rider</th><th scope="col">Status</th><th scope="col">Bookings</th>
        <th scope="col">Remaining after rewards</th><th scope="col">Action</th></tr></thead>
      <tbody>{visible.map(row => {
        const name = names.get(row.id) ?? "Rider";
        const pendingKind = pendingRiders.get(row.id);
        return <tr key={row.id}><td data-label="Rider"><strong>{name}</strong></td>
          <td data-label="Status"><RiderQueueStatus pending={!!pendingKind} /></td>
          <td data-label="Bookings">{row.count}</td>
          <td data-label="Remaining after rewards"><strong className="payment-amount">{paymentAmount(row.remaining)}</strong></td>
          <td data-label="Action"><div className="row-actions">
            {pendingKind === "reward" ? <span className="muted small">Reward payout pending</span>
              : <PayRiderButton riderId={row.id} riderName={name} pending={pendingKind === "online"} actionLabel="Review test payout" />}
            <Link className="text-link" href={riderHref(row.id)} aria-label={`View bookings for ${name}`}>View bookings</Link>
          </div></td>
        </tr>;
      })}</tbody>
    </table></div> : <p className="card empty-state">No online bookings with recorded rider earnings are waiting for payout for this search.</p>}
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
        {pendingRiders.get(riderId) === "reward" ? <span className="muted small">Reward payout pending</span>
          : <PayRiderButton riderId={riderId} riderName={rider.name} pending={pendingRiders.get(riderId) === "online"} actionLabel="Review test payout" />}
      </div>}</div>
    {bookings.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Completed</th><th scope="col">Booking</th><th scope="col">Customer</th>
        <th scope="col">Remaining after rewards</th><th scope="col">Action</th></tr></thead>
      <tbody>{bookings.map(booking => {
        const split = onlineFunding(booking.demoRiderEarnings, booking.rewardDiscount);
        const date = booking.deliveredAt ?? booking.createdAt;
        return <tr key={booking.id}>
          <td data-label={booking.deliveredAt ? "Completed" : "Booking date"}><div><time dateTime={date.toISOString()}>{paymentDate(date)}</time>
            {!booking.deliveredAt && <span className="muted small payment-subline">Booking date</span>}</div></td>
          <td data-label="Booking"><Link className="text-link" href={`/dashboard/bookings/${booking.id}`}>{booking.refCode}</Link></td>
          <td data-label="Customer">{booking.customer.name}</td>
          <td data-label="Remaining after rewards"><strong className="payment-amount">{paymentAmount(split.onlineCents / 100)}</strong></td>
          <td data-label="Action"><Link className="text-link" href={`/dashboard/bookings/${booking.id}?tab=payout`}>Open payout record</Link></td>
        </tr>;
      })}</tbody>
    </table></div> : <p className="card empty-state">{rider ? "No bookings for this rider in this queue." : "Rider not found."}</p>}
    <Pager page={page} pages={pages} total={total} noun="bookings" href={pageHref} />
  </section>;
}
