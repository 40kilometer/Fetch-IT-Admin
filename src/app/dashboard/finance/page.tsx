import Link from "next/link";
import { PageHeader, Pager } from "@/components/admin-ui";
import { PaymentSearch, PaymentTabs } from "@/components/payment-workspace";
import { queryLink, queryValue, type SearchParams } from "@/lib/admin-ui";
import { db } from "@/lib/db";
import { pageNumber } from "@/lib/operations";
import { getPaymentRecords } from "@/lib/payment-records";
import { PAYMENT_METHOD_LABEL } from "@/lib/payment-policy";
import {
  paymentAmount, paymentChannels, paymentDate, paymentFilters, paymentRecordsPath,
  riderPaymentsPath, type PaymentChannel, type PaymentFilter,
} from "@/lib/payment-workspace";
import { requireStaffPage } from "@/lib/staff-access";
import { hasPermission } from "@/lib/staff-policy";

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const staff = await requireStaffPage("finance");
  const canOpenBookings = hasPermission(staff.role, "operations");
  const query = await searchParams;
  const legacyRef = queryValue(query, "ref").trim().slice(0, 100);
  const q = (queryValue(query, "q").trim() || legacyRef).slice(0, 100);
  const requestedChannel = queryValue(query, "method");
  const legacyBooking = !requestedChannel && legacyRef
    ? await db.booking.findUnique({ where: { refCode: legacyRef }, select: { paymentMethod: true } })
    : null;
  const channel: PaymentChannel = requestedChannel === "cash" || legacyBooking?.paymentMethod === "CASH" ? "cash" : "online";
  const requestedStatus = queryValue(query, "status");
  const statusKey = requestedStatus === "success" ? (channel === "cash" ? "confirmed" : "paid") : requestedStatus;
  const filter: PaymentFilter = paymentFilters[channel].find(([value]) => value === statusKey)?.[0] ?? "all";
  const href = (method: PaymentChannel, status: PaymentFilter, search = q, page = 1) =>
    queryLink(paymentRecordsPath, { method, status: status === "all" ? "" : status, q: search }, page);

  const { bookings, total, pages, page } = await getPaymentRecords(db, channel, filter, q, pageNumber(queryValue(query, "page")));
  const amountLabel = channel === "cash" ? "Cash collected" : "Amount";

  return <div className="payment-workspace">
    <PageHeader title="Payment records"><Link className="btn" href={riderPaymentsPath}>View rider payments</Link></PageHeader>
    <PaymentTabs label="Payment method" items={paymentChannels.map(([value, label]) => ({
      label, href: href(value, "all"), current: channel === value,
    }))} />
    <div className="card payment-toolbar">
      <PaymentSearch action={paymentRecordsPath} values={{ method: channel, status: filter }} query={q}
        label="Search payments" placeholder="Reference or name" clearHref={href(channel, filter, "")} />
      <div className="payment-filter-row">
        <PaymentTabs compact label="Payment status" items={paymentFilters[channel].map(([value, label]) => ({
          label, href: href(channel, value), current: filter === value,
        }))} />
        <p className="muted small">{channel === "online" ? "Online payments use test checkout." : "Customers pay riders directly in cash."}</p>
      </div>
    </div>

    {bookings.length ? <div className="card table-card"><table className="responsive-table payment-table">
      <thead><tr><th scope="col">Date</th><th scope="col">{amountLabel}</th><th scope="col">Customer</th>
        <th scope="col">Rider</th><th scope="col">Status</th><th scope="col">Booking</th></tr></thead>
      <tbody>{bookings.map(booking => {
        const paidDate = booking.paidAt ?? booking.customerPaidAt;
        const shownDate = paidDate ?? booking.createdAt;
        const recordedAmount = booking.rewardCovered ? 0 : booking.customerPaidAmount;
        const refunded = booking.paymentStatus === "REFUNDED";
        const label = channel === "online" ? (refunded ? "Refunded" : "Paid")
          : booking.rewardCovered ? "Covered by rewards" : "Confirmed";
        return <tr key={booking.id}>
          <td data-label="Date"><div><time dateTime={shownDate.toISOString()}>{paymentDate(shownDate)}</time>
            <span className="muted small payment-subline">{paidDate ? "Payment date" : "Booking date"}</span></div></td>
          <td data-label={amountLabel}><div><strong className="payment-amount">{paymentAmount(recordedAmount ?? booking.totalFare.minus(booking.rewardDiscount))}</strong>
            {Number(booking.rewardDiscount) > 0 ? <span className="muted small payment-subline">
              {paymentAmount(booking.totalFare)} fare · {paymentAmount(booking.rewardDiscount)} voucher{refunded ? " returned" : ""}
            </span> : recordedAmount === null && <span className="muted small payment-subline">Booking fare</span>}</div></td>
          <td data-label="Customer">{booking.customerName}</td>
          <td data-label="Rider"><span className={booking.riderName ? undefined : "muted"}>{booking.riderName ?? "Unassigned"}</span></td>
          <td data-label="Status"><div><span className={`badge badge-${refunded || booking.rewardCovered ? "blue" : "green"}`}>{label}</span>
            {channel === "online" && <span className="muted small payment-subline">{PAYMENT_METHOD_LABEL[booking.paymentMethod]}{booking.demoPayoutAt ? " · Payout recorded" : ""}</span>}
          </div></td>
          <td data-label="Booking">{canOpenBookings ? <Link className="text-link" href={`/dashboard/bookings/${booking.id}`}>{booking.refCode}</Link> : booking.refCode}</td>
        </tr>;
      })}</tbody>
    </table></div> : <p className="card empty-state">No {channel} payments match these filters.</p>}
    <Pager page={page} pages={pages} total={total} noun="payment records" href={next => href(channel, filter, q, next)} />
  </div>;
}
