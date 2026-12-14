import Link from "next/link";
import { Pager } from "@/components/admin-ui";
import { PayRiderButton, RefreshRiderPaymentViews } from "@/components/pay-rider-button";
import { db } from "@/lib/db";
import { PAGE_SIZE } from "@/lib/operations";
import { paymentAmount } from "@/lib/payment-workspace";
import { readRewardPayoutBookings } from "@/lib/rider-reward-payout";

export async function RiderRewardCredits({ search, riderId, currentPage, pageHref, backHref, previewHref }: {
  search: string;
  riderId: string;
  currentPage: number;
  pageHref: (page: number) => string;
  backHref: string;
  previewHref?: string;
}) {
  const credits = (await readRewardPayoutBookings(db, { search, riderId })).reverse();
  const pages = Math.max(1, Math.ceil(credits.length / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const rows = previewHref ? credits.filter(booking => booking.paymentMethod === "CASH" && booking.eligibleForTestPayout && !booking.demoPayoutAt).slice(0, 5)
    : credits.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const total = credits.reduce((sum, booking) => sum + booking.cents, 0);
  if (previewHref && !rows.length) return null;

  return <section aria-label="Reward credits">
    {previewHref && <div className="page-heading"><h2>Reward credit payouts</h2>
      <Link className="btn" href={previewHref}>View all reward credits</Link>
    </div>}
    {riderId && <Link className="back-link" href={backHref}>← Back to reward credits</Link>}
    {!previewHref && rows.some(booking => booking.demoPayoutReference && !booking.demoPayoutAt) &&
      <RefreshRiderPaymentViews checkProvider />}
    {!previewHref && <dl className="payment-summary" aria-label="Reward credit totals">
      <div><dt>Bookings with credit</dt><dd>{credits.length.toLocaleString("en-PH")}</dd></div>
      <div><dt>Reward credits earned</dt><dd>{paymentAmount(total / 100)}</dd></div>
    </dl>}
    {rows.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr>
        <th scope="col">Rider</th><th scope="col">Booking</th><th scope="col">Reward credit</th><th scope="col">Test payout</th>
      </tr></thead>
      <tbody>{rows.map(booking => <tr key={booking.id}>
        <td data-label="Rider"><Link className="text-link" href={`/dashboard/riders/${booking.riderId}`}>{booking.riderName}</Link></td>
        <td data-label="Booking"><Link className="text-link" href={`/dashboard/bookings/${booking.id}`}>{booking.refCode}</Link></td>
        <td data-label="Reward credit"><strong className="payment-amount">{paymentAmount(booking.cents / 100)}</strong></td>
        <td data-label="Test payout">{booking.demoPayoutAt ? <span className="badge badge-green">Test payout confirmed</span>
          : booking.paymentMethod !== "CASH" ? (booking.demoPayoutReference ? "Online payout pending" : "Included in online payout")
          : booking.eligibleForTestPayout ? <PayRiderButton riderId={booking.riderId} riderName={booking.riderName}
            kind="reward" pending={Boolean(booking.demoPayoutReference)} />
          : "Unavailable for this booking"}</td>
      </tr>)}</tbody>
    </table></div> : <p className="card empty-state">No earned reward credits match this search.</p>}
    {!previewHref && <Pager page={page} pages={pages} total={credits.length} noun="bookings" href={pageHref} />}
  </section>;
}
