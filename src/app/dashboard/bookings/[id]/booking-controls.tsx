"use client";
import { useRef, useState } from "react";
import { WorkspaceTabs } from "@/components/workspace-tabs";
import { useRouter } from "next/navigation";
import { PAYMENT_STATUS_LABEL, canReviewCashPaymentStatus, type PaymentStatus } from "@/lib/payment-policy";
export function BookingControls({ id, status, paymentStatus, reference, canAssign, riders, demo = false, canPayout = false, payoutRecorded = false, payoutStarted = false, usesRewardPayout = false, openPayout = false }: { id: string; status: string; paymentStatus: PaymentStatus; reference: string | null; canAssign: boolean; riders: { id: string; name: string }[]; demo?: boolean; canPayout?: boolean; payoutRecorded?: boolean; payoutStarted?: boolean; usesRewardPayout?: boolean; openPayout?: boolean }) {
  const router = useRouter();
  const paymentOptions = (Object.keys(PAYMENT_STATUS_LABEL) as PaymentStatus[]).filter(value =>
    demo ? value === "REFUNDED" : canReviewCashPaymentStatus(status, value),
  );
  const selectedPaymentStatus = demo ? "REFUNDED" : paymentOptions.includes(paymentStatus) ? paymentStatus : "";
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function send(event: React.FormEvent<HTMLFormElement>, action: "payment" | "assign" | "demo-payout") {
    event.preventDefault(); if (pending.current) return;
    const form = new FormData(event.currentTarget);
    pending.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/bookings/${id}/${action}`, { method: action === "payment" ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(form)) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Couldn’t save this change.");
      setMessage(data.message); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "Service unavailable."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <><WorkspaceTabs label="Booking actions" defaultValue={demo && openPayout ? "payout" : canAssign ? "assignment" : "payment"} items={[{ id: "payment", label: "Payment review", content: <>
    <section className="card" style={{ padding: 20 }}><h2>Payment review</h2><p className="muted small">{demo ? "Updates the payment record without transferring funds. Cancelling an active online booking records a refund." : "Update the record after checking the payment. Record a refund only after returning the money."}</p>
      {(!demo || (status === "DELIVERED" && paymentStatus === "PAID" && !payoutRecorded && !payoutStarted)) && <form onSubmit={event => send(event, "payment")}>
        <label>Payment status<select className="input" name="status" defaultValue={selectedPaymentStatus} required disabled={busy || paymentStatus === "REFUNDED"}>{!selectedPaymentStatus && <option value="" disabled>Choose a payment status</option>}{paymentOptions.map(value => <option key={value} value={value}>{PAYMENT_STATUS_LABEL[value]}</option>)}</select></label>
        <label>Reference number<input className="input" name="reference" defaultValue={reference ?? ""} maxLength={100} disabled={busy} /></label>
        <label>Reason / evidence<textarea required className="input" name="reason" maxLength={500} disabled={busy} placeholder="Describe how the payment was verified or corrected." /></label>
        <button className="btn btn-primary" disabled={busy || paymentStatus === "REFUNDED"}>{busy ? "Saving…" : demo ? "Record refund" : "Save payment review"}</button>
      </form>}
    </section>
    </> }, { id: "assignment", label: "Rider assignment", content: <>
    <section className="card" style={{ padding: 20 }}><h2>{status === "PENDING" ? "Assign rider" : "Reassign rider"}</h2><p className="muted small">Only online riders with the correct vehicle and no active booking are eligible. Offers expire after 2 minutes.</p>
      {canAssign ? <form onSubmit={event => send(event, "assign")}><label>Rider<select className="input" name="riderId" required disabled={busy}><option value="">Choose a rider</option>{riders.map(rider => <option key={rider.id} value={rider.id}>{rider.name}</option>)}</select></label><label>Reason<textarea name="reason" className="input" required maxLength={500} disabled={busy} /></label><button className="btn btn-primary" disabled={busy || !riders.length}>{busy ? "Saving…" : "Send booking offer"}</button>{!riders.length && <p className="muted small">No eligible riders are online.</p>}</form> : <p className="muted small">Assignment requires a due booking before pickup. Online payment must succeed first; cash confirmations prevent reassignment.</p>}
    </section>
    </> }, ...(demo ? [{ id: "payout", label: "Payout", content: <section className="card" style={{ padding: 20 }}><h2>Rider payout</h2><p className="muted small">Record the payout reference. This does not initiate a transfer.</p>{canPayout ? <form onSubmit={event => send(event, "demo-payout")}><label>Payout reference<input className="input" name="reference" required maxLength={100} disabled={busy} placeholder="e.g. PAYOUT-001" /></label><label>Review note<textarea className="input" name="reason" required maxLength={500} disabled={busy} /></label><button className="btn btn-primary" disabled={busy}>{busy ? "Recording…" : "Record payout"}</button></form> : <p className="muted small">{payoutRecorded ? "A payout is already recorded." : usesRewardPayout ? "Use Rider payments in Admin to pay the reward credit and any remaining earnings separately." : payoutStarted ? "A test payout is in progress." : "Available after a paid booking is completed and rider earnings are recorded."}</p>}</section> }] : [])]} />
    {message && <p role="status" className="success-message">{message}</p>}{error && <p role="alert" className="error-message">{error}</p>}
  </>;
}
