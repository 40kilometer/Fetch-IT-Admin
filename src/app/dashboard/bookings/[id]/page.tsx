import { onlineFunding } from "@/lib/online-funding";
import { dispatchSelect, freshPresenceWhere } from '@/lib/matching-policy';
import { requireAdminPage } from "@/lib/admin-access";
import { humanize, type SearchParams } from "@/lib/admin-ui";
import { BookingControls } from "./booking-controls";
import { PAYMENT_STATUS_LABEL, PAYMENT_METHOD_LABEL, isDemoPayment } from "@/lib/payment-policy";
import { paymentAmount } from "@/lib/payment-workspace";
import { expireRiderOffers } from "@/lib/dispatch";
import { riderSelect } from "@/lib/db-data";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { StatusBadge } from "../../status-badge";
import { BOOKING_TYPE_LABEL, VEHICLE_LABEL } from "@/lib/constants";
import { CancelButton } from "./cancel-button";
import { BookingTimeline } from "../booking-timeline";
import { DeliveryProofPhotos } from "@/components/delivery-proof-photos";
import {PaymentRecordStatus} from '@/components/payment-record-status';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="detail-row">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export default async function BookingDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<SearchParams> }) {
  await requireAdminPage();
  const openPayout = (await searchParams)?.tab === "payout";
  await expireRiderOffers(db);
  const { id } = await params;
  const booking = await db.booking.findUnique({
      where: { id },
      include: { dispatch: { select: { ...dispatchSelect, lastReason: true } }, deliveryProofs: { orderBy: { createdAt: "desc" } }, paymentEvents: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 }, customer: true, rider: { select: riderSelect }, events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
    });
  if (!booking) notFound();

  const isFinal = booking.status === "DELIVERED" || booking.status === "CANCELLED";
  const isRide = booking.type === "RIDE";
  const demo = isDemoPayment(booking.paymentMethod);
  const { rewardDiscount } = booking;
  const hasReward = rewardDiscount.gt(0);
  const canAssign = ["PENDING", "MATCHED", "ACCEPTED"].includes(booking.status) && !booking.pickedUpAt && (demo ? booking.paymentStatus === "PAID" : !booking.customerPaidAt && !booking.riderReceivedAt && !["PAID", "REFUNDED"].includes(booking.paymentStatus)) && (!booking.scheduledAt || booking.scheduledAt <= new Date());
  const riders = canAssign ? await db.user.findMany({ where: { role: "RIDER", isBanned: false, id: { not: booking.riderId ?? "" }, riderProfile: { vehicleClass: booking.vehicleClass }, riderPresence: freshPresenceWhere(), bookingsAsRider: { none: { status: { in: ["MATCHED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT"] } } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];

  return (
    <div>
      <Link href="/dashboard/bookings" style={{ fontSize: 14, color: "var(--text-muted)" }}>← Back to bookings</Link>
      <div className="page-heading" style={{ marginTop: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h1 style={{ fontSize: 28, fontWeight: 600, margin: 0 }}>{booking.refCode}</h1>
          <span
            style={{
              padding: "3px 12px",
              borderRadius: 999,
              fontSize: 13,
              fontWeight: 600,
              ...(isRide
                ? { background: "#d1fae5", color: "#065f46" }
                : { background: "#fef3c7", color: "#92400e" }),
            }}
          >
            {BOOKING_TYPE_LABEL[booking.type] ?? booking.type}
          </span>
        </div>
        <StatusBadge status={booking.status} type={booking.type} />
      </div>

      <BookingTimeline booking={booking} />
      {booking.dispatch && <section className="card" style={{padding:20,marginBottom:20}}><h2>Automatic matching</h2><Row label="Progress" value={booking.dispatch.phase==='OFFERED'?'Exclusive offer awaiting acceptance':booking.dispatch.phase==='SEARCHING'?'Checking nearby riders':booking.dispatch.phase==='OPEN'?'Released to open requests':'Matching finished / manual dispatch'}/><Row label="Offers sent" value={String(booking.dispatch.attempts)}/>{booking.dispatch.pickupEtaSeconds!==null && <Row label="Estimated pickup travel time" value={Math.max(1,Math.ceil(booking.dispatch.pickupEtaSeconds/60))+' min · no live traffic'}/>}<p className="muted">{booking.dispatch.lastReason}</p></section>}
      <DeliveryProofPhotos bookingId={booking.id} proofs={booking.deliveryProofs} />
      {booking.events.length > 0 && <section className="card" style={{ padding: 20, marginBottom: 20 }}>
        <h2 style={{ fontSize: 15 }}>Booking history</h2>
        {booking.events.map(event => <div className="detail-row" key={event.id}>
          <span>{event.createdAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</span>
          <span>{event.actorName} · {humanize(event.action)} · {humanize(event.toStatus)}{event.reason ? ` · ${event.reason}` : ""}</span>
        </div>)}
      </section>}
      <div className="detail-grid">
        <div className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginTop: 0 }}>Route</h2>
          {booking.ticketId && (
            <Row
              label="Tracking ticket"
              value={<span style={{ fontFamily: "monospace" }}>{booking.ticketId}</span>}
            />
          )}
          <Row label="Pickup" value={booking.pickupLabel} />
          <Row label="Drop-off" value={booking.dropoffLabel} />
          <Row label="Distance" value={`${booking.distanceKm} km`} />
          <Row label="Vehicle" value={VEHICLE_LABEL[booking.vehicleClass] ?? booking.vehicleClass} />
          {isRide ? (
            <Row label="Passengers" value={String(booking.passengers ?? 1)} />
          ) : (
            <Row label="Cargo weight" value={`${booking.cargoWeightKg} kg`} />
          )}
        </div>

        <div className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginTop: 0 }}>Fare</h2>
          <Row label="Base fare" value={`₱${booking.baseFare.toFixed(2)}`} />
          <Row label="Surge" value={`×${booking.surgeMultiplier.toFixed(1)}`} />
          <Row label={hasReward ? "Fare before rewards" : "Total"} value={`₱${booking.totalFare.toFixed(2)} ${booking.currency}`} />
          {hasReward && <>
            <Row label={booking.paymentStatus === "REFUNDED" || booking.status === "CANCELLED" ? "Voucher returned" : "Fetch-It voucher"} value={`−${paymentAmount(rewardDiscount)}`} />
            <Row label={demo ? (booking.paymentStatus === "REFUNDED" ? "Online refund" : "Paid online") : "Cash due after reward"} value={<strong>{paymentAmount(booking.totalFare.minus(rewardDiscount))}</strong>} />
          </>}
          <Row label="Payment method" value={PAYMENT_METHOD_LABEL[booking.paymentMethod]} />
          {demo && <><p className="muted small">Online entries are records only; these controls do not transfer funds.</p><Row label="Commission rate" value={`${(booking.demoCommissionBps ?? 0) / 100}%`} /><Row label="Commission" value={booking.demoCommission === null ? "After completion" : `₱${booking.demoCommission.toFixed(2)}`} /><Row label="Rider earnings" value={booking.demoRiderEarnings === null ? "After completion" : `₱${booking.demoRiderEarnings.toFixed(2)}`} />{booking.demoRiderEarnings && booking.rewardDiscount.gt(0) && <Row label="Funding" value={`Online ₱${(onlineFunding(booking.demoRiderEarnings, booking.rewardDiscount).onlineCents / 100).toFixed(2)} · Reward credits ₱${(onlineFunding(booking.demoRiderEarnings, booking.rewardDiscount).rewardCents / 100).toFixed(2)}`} />}<Row label="Payout" value={booking.demoPayoutAt?.toLocaleString("en-PH", { timeZone: "Asia/Manila" }) ?? (booking.demoPayoutReference?.startsWith("PARTIAL-") ? "Partially paid" : booking.demoPayoutReference ? "Pending" : "Not recorded")} /><Row label="Payout reference" value={booking.demoPayoutReference?.replace(/^PARTIAL-/, "") ?? "—"} /></>}
          <Row label="Payment status" value={<PaymentRecordStatus record={booking} />} />
          <Row label="Customer confirmation" value={booking.customerPaidAt ? `₱${booking.customerPaidAmount?.toFixed(2)} · ${booking.customerPaidAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })}` : "Not yet confirmed"} />
          {!demo && <Row label="Rider confirmation" value={booking.riderReceivedAt ? `₱${booking.riderReceivedAmount?.toFixed(2)} · ${booking.riderReceivedAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })}` : "Not yet confirmed"} />}
          <Row label="Paid at" value={booking.paidAt?.toLocaleString("en-PH", { timeZone: "Asia/Manila" }) ?? "—"} />
          <Row label="Payment reference" value={booking.paymentReference ?? "—"} />
          {booking.cancellationReason && <Row label="Cancellation reason" value={booking.cancellationReason} />}
          <Row label="Created" value={new Date(booking.createdAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} />
          {booking.deliveredAt && <Row label="Completed" value={new Date(booking.deliveredAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} />}
          {booking.cancelledAt && <Row label="Cancelled" value={new Date(booking.cancelledAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} />}
        </div>

        <div className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginTop: 0 }}>Customer</h2>
          <Row label="Name" value={<Link className="text-link" href={`/dashboard/customers/${booking.customerId}`}>{booking.customer.name}</Link>} />
          <Row label="Email" value={booking.customer.email} />
          <Row label="Phone" value={booking.customer.phone ?? "—"} />
        </div>

        <div className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginTop: 0 }}>Rider</h2>
          {booking.rider ? (
            <>
              <Row label="Name" value={<Link className="text-link" href={`/dashboard/riders/${booking.riderId}`}>{booking.rider.name}</Link>} />
              <Row label="Vehicle plate" value={booking.rider.riderProfile?.vehiclePlate ?? "—"} />
              <Row label="Rating" value={(booking.rider.riderProfile?.rating ?? 5).toFixed(1)} />
            </>
          ) : (
            <p style={{ color: "var(--text-muted)", fontSize: 14 }}>No rider assigned yet.</p>
          )}
        </div>
      </div>

      {booking.assignmentExpiresAt && <p className="muted small">Rider offer expires: {booking.assignmentExpiresAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</p>}
      <BookingControls key={booking.updatedAt.toISOString()} id={booking.id} status={booking.status} paymentStatus={booking.paymentStatus} reference={booking.paymentReference} canAssign={canAssign} riders={riders} demo={demo} openPayout={openPayout} canPayout={demo && booking.status === "DELIVERED" && booking.paymentStatus === "PAID" && booking.demoRiderEarnings !== null && !booking.rewardDiscount.gt(0) && !booking.demoPayoutAt && !booking.demoPayoutReference} payoutRecorded={!!booking.demoPayoutAt} payoutStarted={!!booking.demoPayoutReference} usesRewardPayout={booking.rewardDiscount.gt(0)} />
      <section className="card" style={{ padding: 20, marginTop: 20 }}><h2>Payment history</h2>{booking.paymentEvents.map(event => <div className="detail-row" key={event.id}><span>{event.createdAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</span><span>{event.actorName} · {humanize(event.action)} · {PAYMENT_STATUS_LABEL[event.toStatus]}{event.amount ? ` · ₱${event.amount.toFixed(2)}` : ""}{event.reason ? ` · ${event.reason}` : ""}{event.reference ? ` · ${event.reference}` : ""}</span></div>)}{!booking.paymentEvents.length && <p className="muted small">No payment confirmations yet.</p>}</section>
      <div style={{ marginTop: 20 }}>
        <CancelButton bookingId={booking.id} reference={booking.refCode} disabled={isFinal} />
        {isFinal && (
          <span style={{ marginLeft: 10, fontSize: 13, color: "var(--text-muted)" }}>
            This booking is already {booking.status.toLowerCase()}.
          </span>
        )}
      </div>
    </div>
  );
}
