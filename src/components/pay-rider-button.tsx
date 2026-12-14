"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { paymentAmount, payoutArrival } from "@/lib/payment-workspace";
import type { PayoutMethod } from "@/lib/xendit-test-payout";

type Destination = { channel: string; lastFour: string; accountHolder: string };
type Review = {
  riderName: string; revision: string; reference: string; totalCents: number; hasMore: boolean; available: boolean;
  destination: Destination;
  method: PayoutMethod;
  retryBlocked?: boolean;
  options: (Destination & { method: PayoutMethod; revision: string })[];
  current: Receipt | null;
  items: { id: string; reference: string; cents: number; onlineCents?: number; rewardCents?: number }[];
};
type Receipt = {
  reference: string; totalCents: number; bookingCount: number;
  status: "PROCESSING" | "SUCCEEDED" | "FAILED";
  providerId: string | null; failure: string | null; estimatedArrivalAt: string | null;
};
const endpoint = "/api/rider-payments/payout";

export function RefreshRiderPaymentViews({ checkProvider = false }: { checkProvider?: boolean }) {
  const router = useRouter();

  useEffect(() => {
    let busy = false;
    const stop = new AbortController();
    const timer = setInterval(() => {
      if (busy || document.hidden || document.querySelector(".rider-payout-dialog[open]")) return;
      busy = true;
      void (async () => {
        try {
          if (checkProvider) await refreshProvider(stop.signal);
        } catch {
          // The next refresh retries a transient provider or connection error.
        } finally {
          busy = false;
          if (!stop.signal.aborted) router.refresh();
        }
      })();
    }, 10000);
    return () => { stop.abort(); clearInterval(timer); };
  }, [router, checkProvider]);

  return null;
}

function refreshProvider(signal: AbortSignal) {
  return fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "refresh" }), signal,
  });
}

export function PayRiderButton({ riderId, riderName, bookingId, pending = false, kind = "online", actionLabel }: {
  riderId: string; riderName: string; bookingId?: string; pending?: boolean; kind?: "online" | "reward"; actionLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const headingId = useId();
  const router = useRouter();
  const [review, setReview] = useState<Review | null>(null);
  const [result, setResult] = useState<Receipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [open, setOpen] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState("");
  const selected = review?.options.find(option => option.method === selectedMethod);
  const destination = review?.current ? review.destination : selected;
  const method = review?.current ? review.method : selected?.method;
  const revision = review?.current ? review.revision : selected?.revision;
  const status = result ?? review?.current;
  const checking = submitted || status?.status === "PROCESSING";
  const terminal = status?.status === "SUCCEEDED" || status?.status === "FAILED";
  const total = review ? paymentAmount(review.totalCents / 100) : "";
  const trackingReference = open && checking && !terminal && !review?.retryBlocked ? review?.reference : undefined;
  const providerId = status?.providerId;
  const action = pending ? "View payout" : actionLabel ?? (kind === "reward" ? "Test reward payout" : "Pay rider");
  const rewardCents = review?.items.reduce((sum, item) => sum + (item.rewardCents ?? 0), 0) ?? 0;

  useEffect(() => {
    if (!trackingReference) return;
    const stop = new AbortController();
    const query = new URLSearchParams({ rider: riderId, reference: trackingReference });
    let timer: ReturnType<typeof setTimeout>;

    async function checkPayout() {
      try {
        if (providerId) await refreshProvider(stop.signal);
        const response = await fetch(`${endpoint}?${query}`, { cache: "no-store", signal: stop.signal });
        if (response.ok) {
          const latest: Receipt = await response.json();
          if (!stop.signal.aborted) {
            setResult(latest);
            if (latest.providerId || latest.status !== "PROCESSING") setError("");
          }
        }
      } catch {
        // Keep the last confirmed status during a brief connection failure.
      } finally {
        if (!stop.signal.aborted) timer = setTimeout(checkPayout, 10000);
      }
    }

    timer = setTimeout(checkPayout, 5000);
    return () => { stop.abort(); clearTimeout(timer); };
  }, [riderId, trackingReference, providerId]);

  async function loadReview() {
    setLoading(true);
    setReview(null);
    setResult(null);
    setError("");
    setNeedsReview(false);
    setSubmitted(false);
    setSelectedMethod("");
    try {
      const query = new URLSearchParams({ rider: riderId, kind });
      if (bookingId) query.set("booking", bookingId);
      const response = await fetch(`${endpoint}?${query}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load the payout.");
      setReview(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the payout.");
    } finally {
      setLoading(false);
    }
  }

  async function confirmPayout() {
    if (saving.current || !review?.available || !method || !revision || needsReview || terminal) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ riderId, bookingIds: review.items.map(item => item.id), revision, method, reference: review.reference, kind }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNeedsReview(response.status === 409);
        throw new Error(data.error || "Could not confirm the Xendit test payout.");
      }
      setResult(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm the Xendit test payout.");
    } finally {
      setSubmitted(true);
      saving.current = false;
      setBusy(false);
    }
  }

  return <>
    <button type="button" className={pending ? "btn" : "btn btn-primary"} aria-haspopup="dialog" aria-label={`${action}: ${riderName}`} onClick={() => {
      dialog.current?.showModal();
      setOpen(true);
      void loadReview();
    }}>{action}</button>
    <dialog className="inbox-dialog rider-payout-dialog" ref={dialog} aria-labelledby={headingId}
      onCancel={event => { if (saving.current || loading) event.preventDefault(); }}
      onClose={() => {
        setOpen(false);
        if (status || submitted || needsReview) router.refresh();
      }}>
      <h2 id={headingId}>{kind === "reward" ? "Pay reward credit to" : "Pay"} {review?.riderName ?? riderName}</h2>
      <p className="muted small">Xendit Test Mode · No real money moves</p>
      {loading && <p role="status">Loading payout details…</p>}
      {review && <>
        {!review.current && !checking && <label className="rider-payout-method">Payment method
          <select className="input" value={selectedMethod} disabled={busy} onChange={event => setSelectedMethod(event.target.value)}>
            <option value="" disabled>Choose a method</option>
            {review.options.map(option => <option key={option.method} value={option.method}>{option.channel}</option>)}
          </select>
        </label>}
        <dl className="rider-payout-destination">
          <div><dt>{kind === "reward" ? "Reward credit payout" : rewardCents > 0 ? "Total payout" : "Remaining earnings payout"}</dt><dd>{total}</dd></div>
          {kind === "online" && rewardCents > 0 && <>
            <div><dt>Remaining after rewards</dt><dd>{paymentAmount((review.totalCents - rewardCents) / 100)}</dd></div>
            <div><dt>Reward-funded share</dt><dd>{paymentAmount(rewardCents / 100)}</dd></div>
          </>}
          {destination && <div><dt>Send to</dt><dd>{destination.channel} · ending in {destination.lastFour}<span>{destination.accountHolder}</span></dd></div>}
          {status?.status === "PROCESSING" && <div><dt>Estimated arrival</dt><dd>{status.estimatedArrivalAt
            ? <time dateTime={status.estimatedArrivalAt}>{payoutArrival(status.estimatedArrivalAt)}</time>
            : "Waiting for Xendit"}</dd></div>}
        </dl>
        <details>
          <summary>{review.items.length} {review.items.length === 1 ? "booking" : "bookings"} included</summary>
          <dl className="rider-payout-bookings">
            {review.items.map(item => <div key={item.id}><dt>{item.reference}{!!item.rewardCents && <span className="payment-subline muted small">Online {paymentAmount((item.onlineCents ?? 0) / 100)} · Reward credits {paymentAmount(item.rewardCents / 100)}</span>}</dt><dd>{paymentAmount(item.cents / 100)}</dd></div>)}
          </dl>
        </details>
        {review.hasMore && <p className="muted small">This payout covers the oldest {review.items.length} eligible bookings.</p>}
        {!review.available && <p className="muted small">A Xendit development key with Money Out access is needed to send this test payout.</p>}
      </>}
      {status?.status === "PROCESSING" && <p role="status"><span className="badge badge-amber">Pending</span>{" "}
        {review?.retryBlocked ? "Check the earlier combined payout in Xendit before sending another payout."
          : status.providerId ? "Updates automatically when Xendit confirms." : "Waiting for Xendit to acknowledge the payout."}</p>}
      {status?.status === "SUCCEEDED" && <p role="status" className="success-message">Paid. Xendit confirmed this test payout.</p>}
      {status?.status === "FAILED" && <p className="error-message" role="alert">{status.failure}</p>}
      {status?.providerId && <p className="muted small rider-payout-reference">Xendit reference {status.providerId}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
      <div className="row-actions">
        <button autoFocus type="button" className="btn" disabled={busy || loading} onClick={() => dialog.current?.close()}>{checking ? "Done" : "Cancel"}</button>
        {(needsReview || error && !review) && <button type="button" className="btn" disabled={busy || loading} onClick={() => void loadReview()}>Reload review</button>}
        {review && !review.retryBlocked && !needsReview && !terminal && !status?.providerId && <button type="button" className="btn btn-primary" disabled={busy || !review.available || !method} onClick={() => void confirmPayout()}>
          {busy ? "Sending…" : checking ? "Retry test payout" : `Send ${total} test payout`}
        </button>}
      </div>
    </dialog>
  </>;
}
