import Link from "next/link";
import { Pager } from "@/components/admin-ui";
import { PayRiderButton, RefreshRiderPaymentViews } from "@/components/pay-rider-button";
import { db } from "@/lib/db";
import { PAGE_SIZE } from "@/lib/operations";
import { paymentAmount } from "@/lib/payment-workspace";
import { comparePayoutRows, type PayoutSort } from "@/lib/payout-sort";
import { readRewardPayoutBookings } from "@/lib/rider-reward-payout";

export async function RiderRewardCredits({ search, riderId, sort, currentPage, pageHref, backHref }: {
  search: string;
  riderId: string;
  sort: PayoutSort;
  currentPage: number;
  pageHref: (page: number) => string;
  backHref: string;
}) {
  const credits = (await readRewardPayoutBookings(db, { search, riderId }))
    .map(booking => ({ ...booking, time: (booking.deliveredAt ?? booking.createdAt).getTime() }))
    .sort((a, b) => comparePayoutRows(sort, a, b));
  const pages = Math.max(1, Math.ceil(credits.length / PAGE_SIZE));
  const page = Math.min(currentPage, pages);
  const rows = credits.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const total = credits.reduce((sum, booking) => sum + booking.cents, 0);
  return <section aria-label="Reward credits">
    {riderId && <Link className="back-link" href={backHref}>← Back to reward credits</Link>}
    {rows.some(booking => booking.demoPayoutReference && !booking.demoPayoutAt) &&
      <RefreshRiderPaymentViews checkProvider />}
    <dl className="payment-summary" aria-label="Reward credit totals">
      <div><dt>Bookings with credit</dt><dd>{credits.length.toLocaleString("en-PH")}</dd></div>
      <div><dt>Reward credits earned</dt><dd>{paymentAmount(total / 100)}</dd></div>
    </dl>
    {rows.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr>
        <th scope="col">Rider</th><th scope="col">Booking</th><th scope="col">Reward</th>
        <th scope="col">Reward credit</th><th scope="col">Test payout</th>
      </tr></thead>
      <tbody>{rows.map(booking => <tr key={booking.id}>
        <td data-label="Rider"><Link className="text-link" href={`/dashboard/riders/${booking.riderId}`}>{booking.riderName}</Link></td>
        <td data-label="Booking"><Link className="text-link" href={`/dashboard/bookings/${booking.id}`}>{booking.refCode}</Link></td>
        <td data-label="Reward">{booking.type === "RIDE" && booking.rewardStamps === 20 ? "Free standard ride" : "Discount voucher"}</td>
        <td data-label="Reward credit"><strong className="payment-amount">{paymentAmount(booking.cents / 100)}</strong></td>
        <td data-label="Test payout">{booking.demoPayoutAt ? <span className="badge badge-green">Test payout confirmed</span>
          : booking.eligibleForOnlineTestPayout ? <PayRiderButton riderId={booking.riderId} riderName={booking.riderName}
            pending={Boolean(booking.demoPayoutReference)} actionLabel="Review online test payout" />
          : booking.eligibleForTestPayout ? <PayRiderButton riderId={booking.riderId} riderName={booking.riderName}
            kind="reward" pending={Boolean(booking.demoPayoutReference)} />
          : "Unavailable for this booking"}</td>
      </tr>)}</tbody>
    </table></div> : <p className="card empty-state">No earned reward credits match this search.</p>}
    <Pager page={page} pages={pages} total={credits.length} noun="bookings" href={pageHref} />
  </section>;
}
