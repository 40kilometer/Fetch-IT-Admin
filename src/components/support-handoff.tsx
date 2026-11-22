"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { REVIEW_PRIORITIES, reviewLabel } from "@/lib/review-queue";
import {useStaffDraft,DraftNotice} from "./staff-drafts";

export function SupportHandoff({ ticketId, disabled = false }: { ticketId: string; disabled?: boolean }) {
  const router = useRouter(), sending = useRef(false),formRef=useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [error, setError] = useState("");
  const draft=useStaffDraft(`support:${ticketId}:handoff`,"",values=>{for(const name of ["title","helpReason","tried","priority"]){const field=formRef.current?.elements.namedItem(name);if(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement||field instanceof HTMLSelectElement){if(name==="priority"&&!REVIEW_PRIORITIES.includes(values.priority as typeof REVIEW_PRIORITIES[number]))continue;field.value=values[name]??"";}}},{baseline:{title:"",helpReason:"",tried:"",priority:""},labels:{title:"Issue title",helpReason:"Reason for handoff",tried:"Actions already tried",priority:"Handoff priority"}});
  return <details className="section-block handoff-panel"><summary className="btn">Send to Safety Review</summary><form ref={formRef} className="card staff-form" aria-busy={busy} onChange={()=>{if(!formRef.current)return;const data=new FormData(formRef.current);draft.capture(Object.fromEntries(["title","helpReason","tried","priority"].map(name=>[name,String(data.get(name)??"")])));}} onSubmit={async event => {
    event.preventDefault(); if (sending.current) return;
    const form = event.currentTarget, data = new FormData(form);
    sending.current = true; setBusy(true); setSent(false); setError("");
    try {
      const response = await fetch("/api/cases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticketId, kind: "SAFETY", title: data.get("title"), helpReason: data.get("helpReason"), tried: data.get("tried"), priority: data.get("priority") }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "Could not send the request.");
      form.reset();draft.clear({title:"",helpReason:"",tried:"",priority:""}); setSent(true); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not send the request. Please retry."); }
    finally { sending.current = false; setBusy(false); }
  }}><h2>Send to Safety Review</h2><p>Internal handoff. The receiving staff can review the linked customer conversation and booking. This does not resolve the customer’s request.</p><DraftNotice draft={draft}/><fieldset disabled={busy || disabled}>
    <label>Issue title<input className="input" name="title" required maxLength={160} /></label>
    <label>Why does this need Safety Review?<textarea className="input" name="helpReason" required maxLength={1800} rows={4} /></label>
    <label>What have you already tried?<textarea className="input" name="tried" required maxLength={1800} rows={4} /></label>
    <label>How urgent is this?<select className="input" name="priority" required defaultValue=""><option value="" disabled>Choose a priority</option>{REVIEW_PRIORITIES.map(value => <option key={value} value={value}>{reviewLabel(value)}</option>)}</select></label>
  </fieldset>{disabled && <p className="warning-message">Claim this customer request before sending a handoff.</p>}{sent && <p role="status" className="success-message">Your request has been sent to Safety Review. Track updates in <a href="/dashboard/cases?team=safety">Safety handoffs</a>.</p>}{error && <p role="alert" className="error-message">{error}</p>}<button className="btn btn-primary" disabled={busy || disabled}>{busy ? "Sending…" : "Send to Safety Review"}</button></form></details>;
}
