import Link from "next/link";
import { Pager } from "@/components/admin-ui";
import { db } from "@/lib/db";
import { PAGE_SIZE } from "@/lib/operations";
import { paymentAmount, paymentDate } from "@/lib/payment-workspace";
import { readOutstandingRiderFees, readRiderCashActivity } from "@/lib/rider-cash-fees";

export async function RiderFeeQueue({ search, currentPage, riderHref, pageHref }: {
  search: string;
  currentPage: number;
  riderHref: (id: string) => string;
  pageHref: (page: number) => string;
}) {
  const balances = await readOutstandingRiderFees(db, search);
  const pages = Math.max(1, Math.ceil(balances.length / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const riders = balances.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const dueCents = balances.reduce((sum, rider) => sum + rider.dueCents, 0);

  return <>
    <dl className="payment-summary" aria-label="Cash fee totals">
      <div><dt>Riders with a balance</dt><dd>{balances.filter(rider => rider.dueCents > 0).length.toLocaleString("en-PH")}</dd></div>
      <div><dt>Total owed to Fetch-It</dt><dd>{paymentAmount(dueCents / 100)}</dd></div>
    </dl>
    {riders.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Rider</th><th scope="col">Cash booking fees</th>
        <th scope="col">Remitted</th><th scope="col">Owed to Fetch-It</th><th scope="col">Xendit test balance</th><th scope="col">Action</th></tr></thead>
      <tbody>{riders.map(rider => <tr key={rider.id}>
        <td data-label="Rider"><strong>{rider.name}</strong></td>
        <td data-label="Cash booking fees">{paymentAmount(rider.feeCents / 100)}</td>
        <td data-label="Remitted">{paymentAmount(rider.remittedCents / 100)}</td>
        <td data-label="Owed to Fetch-It"><strong className="payment-amount">{paymentAmount(rider.dueCents / 100)}</strong></td>
        <td data-label="Xendit test balance">{rider.test ? <>
          <strong className="payment-amount">{paymentAmount(rider.test.dueCents / 100)}</strong>
          <span className="muted small payment-subline">{paymentAmount(rider.test.paidCents / 100)} paid in Test Mode</span>
          {rider.test.pendingCents > 0 && <span className="badge badge-amber">Pending</span>}
        </> : <span className="muted">—</span>}</td>
        <td data-label="Action"><Link className="text-link" href={riderHref(rider.id)}
          aria-label={`View fee activity for ${rider.name}`}>View fee activity</Link></td>
      </tr>)}</tbody>
    </table></div> : <p className="card empty-state">{search
      ? "No riders with an outstanding cash fee balance match this search."
      : "No riders have outstanding cash booking fees."}</p>}
    <Pager page={page} pages={pages} total={balances.length} noun="riders" href={pageHref} />
  </>;
}

export async function RiderFeeActivity({ riderId, currentPage, backHref, pageHref }: {
  riderId: string;
  currentPage: number;
  backHref: string;
  pageHref: (page: number) => string;
}) {
  const rider = await db.user.findFirst({ where: { id: riderId, role: "RIDER" }, select: { name: true } });
  if (!rider) return <><Link className="back-link" href={backHref}>← Back to riders</Link><p className="card empty-state">Rider not found.</p></>;
  const activity = await readRiderCashActivity(db, riderId, currentPage);

  return <section aria-labelledby="rider-fee-activity">
    <Link className="back-link" href={backHref}>← Back to riders</Link>
    <h2 id="rider-fee-activity">{rider.name}</h2>
    <dl className="payment-summary" aria-label="Rider cash fee balance">
      <div><dt>Cash booking fees</dt><dd>{paymentAmount(activity.bookingFees)}</dd></div>
      <div><dt>Remitted</dt><dd>{paymentAmount(activity.remitted)}</dd></div>
      <div><dt>Owed to Fetch-It</dt><dd>{paymentAmount(activity.outstanding)}</dd></div>
    </dl>
    {activity.test && <section className="rider-payout-activity" aria-labelledby="rider-fee-test-history">
      <h3 id="rider-fee-test-history">Xendit test payments</h3>
      <dl className="payment-summary">
        <div><dt>Test payments confirmed</dt><dd>{paymentAmount(activity.test.paidCents / 100)}</dd></div>
        <div><dt>Test balance due</dt><dd>{paymentAmount(activity.test.dueCents / 100)}</dd></div>
      </dl>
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
    <h3>Remittance history</h3>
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
    </nav>}
  </section>;
}
