import Link from "next/link";
import { Pager } from "@/components/admin-ui";
import { db } from "@/lib/db";
import { PAGE_SIZE } from "@/lib/operations";
import { displayedFeeDueCents, paymentAmount, paymentDate, type RiderFeeBalanceMode } from "@/lib/payment-workspace";
import { readOutstandingRiderFees, readRiderCashActivity } from "@/lib/rider-cash-fees";
import { formatFeeDeadline, type RiderFeeDeadline } from "@/lib/rider-fee-deadline";

function FeeDeadline({ deadline, dueCents }: { deadline: RiderFeeDeadline | null; dueCents: number }) {
  if (dueCents <= 0) return <span className="badge badge-green">Settled</span>;
  if (!deadline) return <span className="muted small">Start time unavailable</span>;
  return <>
    <time dateTime={deadline.dueAt}>{formatFeeDeadline(deadline.dueAt)}</time>
    {deadline.status === "grace" && <small className="muted payment-subline">
      Grace until <time dateTime={deadline.graceEndsAt}>{formatFeeDeadline(deadline.graceEndsAt)}</time>
    </small>}
    {deadline.status === "overdue" && <span className="badge badge-red payment-subline">Overdue</span>}
  </>;
}

export async function RiderFeeQueue({ search, mode, currentPage, riderHref, pageHref }: {
  search: string;
  mode: RiderFeeBalanceMode;
  currentPage: number;
  riderHref: (id: string) => string;
  pageHref: (page: number) => string;
}) {
  const isTest = mode === "test";
  const balances = (await readOutstandingRiderFees(db, search))
    .map(rider => ({ ...rider, displayedDueCents: displayedFeeDueCents(rider.dueCents, rider.test, mode) }))
    .filter(rider => isTest || rider.dueCents > 0)
    .sort((a, b) => b.displayedDueCents - a.displayedDueCents || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(balances.length / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const riders = balances.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const dueCents = balances.reduce((sum, rider) => sum + rider.displayedDueCents, 0);

  return <>
    <dl className="payment-summary" aria-label={isTest ? "Test fee totals" : "Actual fee totals"}>
      <div><dt>Riders with a balance</dt><dd>{balances.filter(rider => rider.displayedDueCents > 0).length.toLocaleString("en-PH")}</dd></div>
      <div><dt>{isTest ? "Total owed to Fetch-It (test)" : "Total owed to Fetch-It"}</dt><dd>{paymentAmount(dueCents / 100)}</dd></div>
    </dl>
    {riders.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Rider</th><th scope="col">Cash booking fees</th>
        <th scope="col">Remitted</th>{isTest && <th scope="col">Xendit test payments</th>}<th scope="col">{isTest ? "Owed to Fetch-It (test)" : "Owed to Fetch-It"}</th><th scope="col">Due</th><th scope="col">Action</th></tr></thead>
      <tbody>{riders.map(rider => <tr key={rider.id}>
        <td data-label="Rider"><strong>{rider.name}</strong></td>
        <td data-label="Cash booking fees">{paymentAmount(rider.feeCents / 100)}</td>
        <td data-label="Remitted">{paymentAmount(rider.remittedCents / 100)}</td>
        {isTest && <td data-label="Xendit test payments">
          {paymentAmount((rider.test?.paidCents ?? 0) / 100)}
          {(rider.test?.pendingCents ?? 0) > 0 && <span className="badge badge-amber payment-subline">Pending</span>}
        </td>}
        <td data-label={isTest ? "Owed to Fetch-It (test)" : "Owed to Fetch-It"}><strong className="payment-amount">{paymentAmount(rider.displayedDueCents / 100)}</strong></td>
        <td data-label="Due"><FeeDeadline dueCents={rider.displayedDueCents} deadline={isTest && rider.test ? rider.test.deadline : rider.deadline} /></td>
        <td data-label="Action"><Link className="text-link" href={riderHref(rider.id)}
          aria-label={`View fee activity for ${rider.name}`}>View fee activity</Link></td>
      </tr>)}</tbody>
    </table></div> : <p className="card empty-state">{search
      ? "No rider fee activity matches this search."
      : "No riders have outstanding cash booking fees."}</p>}
    <Pager page={page} pages={pages} total={balances.length} noun="riders" href={pageHref} />
  </>;
}

export async function RiderFeeActivity({ riderId, mode, currentPage, backHref, pageHref }: {
  riderId: string;
  mode: RiderFeeBalanceMode;
  currentPage: number;
  backHref: string;
  pageHref: (page: number) => string;
}) {
  const rider = await db.user.findFirst({ where: { id: riderId, role: "RIDER" }, select: { name: true } });
  if (!rider) return <><Link className="back-link" href={backHref}>← Back to riders</Link><p className="card empty-state">Rider not found.</p></>;
  const activity = await readRiderCashActivity(db, riderId, currentPage);
  const isTest = mode === "test";
  const displayedDueCents = displayedFeeDueCents(Math.round(activity.outstanding * 100), activity.test, mode);

  return <section aria-labelledby="rider-fee-activity">
    <Link className="back-link" href={backHref}>← Back to riders</Link>
    <h2 id="rider-fee-activity">{rider.name}</h2>
    <dl className="payment-summary" aria-label={isTest ? "Rider test fee balance" : "Rider actual fee balance"}>
      <div><dt>Cash booking fees</dt><dd>{paymentAmount(activity.bookingFees)}</dd></div>
      <div><dt>Remitted</dt><dd>{paymentAmount(activity.remitted)}</dd></div>
      {isTest && <div><dt>Xendit test payments</dt><dd>{paymentAmount((activity.test?.paidCents ?? 0) / 100)}</dd></div>}
      <div><dt>{isTest ? "Owed to Fetch-It (test)" : "Owed to Fetch-It"}</dt><dd>{paymentAmount(displayedDueCents / 100)}</dd></div>
    </dl>
    <p className="payment-context"><strong>Due </strong><FeeDeadline dueCents={displayedDueCents} deadline={isTest && activity.test ? activity.test.deadline : activity.deadline} /></p>
    {isTest && activity.test && <section className="rider-payout-activity" aria-labelledby="rider-fee-test-history">
      <h3 id="rider-fee-test-history">Xendit test payments</h3>
      <div className="card table-card"><table className="responsive-table payment-table">
        <thead><tr><th scope="col">Date</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Xendit reference</th></tr></thead>
        <tbody>{activity.test.history.map(({ reference, amountCents, status, recordedAt }) => <tr key={reference ?? recordedAt.toISOString()}>
          <td data-label="Date"><time dateTime={recordedAt.toISOString()}>{paymentDate(recordedAt)}</time></td>
          <td data-label="Amount">{paymentAmount(amountCents / 100)}</td>
          <td data-label="Status"><span className={status === "PAID" ? "badge badge-green" : "badge badge-amber"}>{status === "PAID" ? "Paid" : "Pending"}</span></td>
          <td data-label="Xendit reference">{reference ?? "Awaiting confirmation"}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
    {activity.faresNeedingReview > 0 && <p className="warning-message">
      {activity.faresNeedingReview} {activity.faresNeedingReview === 1 ? "cash booking needs" : "cash bookings need"} review and {activity.faresNeedingReview === 1 ? "is" : "are"} excluded from this balance.
    </p>}
    {!isTest && <><h3>Remittance history</h3>
    {activity.history.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Date</th><th scope="col">Reference</th><th scope="col">Entry</th><th scope="col">Amount</th></tr></thead>
      <tbody>{activity.history.map(entry => <tr key={entry.id}>
        <td data-label="Date"><time dateTime={entry.createdAt}>{paymentDate(new Date(entry.createdAt))}</time></td>
        <td data-label="Reference">{entry.reference ?? entry.reversalOf ?? "—"}</td>
        <td data-label="Entry">{entry.reversalOf ? "Reversal" : entry.reversed ? "Remittance reversed" : "Remittance"}</td>
        <td data-label="Amount"><strong className="payment-amount">{paymentAmount(entry.amount)}</strong></td>
      </tr>)}</tbody>
    </table></div> : <p className="card empty-state">{currentPage > 1 ? "No remittances on this page." : "No remittances recorded yet."}</p>}
    {(currentPage > 1 || activity.hasMoreHistory) && <nav className="pagination" aria-label="Remittance history pages">
      {currentPage > 1 && <Link className="btn" href={pageHref(currentPage - 1)}>Previous</Link>}
      {activity.hasMoreHistory && <Link className="btn" href={pageHref(currentPage + 1)}>Next</Link>}
    </nav>}</>}
  </section>;
}
