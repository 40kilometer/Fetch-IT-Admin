"use client";

import { useState } from "react";
import type { FormEvent } from "react";

type Area = { id: string; name: string };

export function RiderCoverageEditor({ riderId, initialAreas, options }: {
  riderId: string; initialAreas: string[]; options: Area[];
}) {
  const [saved, setSaved] = useState(initialAreas);
  const [selected, setSelected] = useState(initialAreas);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);
  const changed = selected.length !== saved.length || selected.some(area => !saved.includes(area));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !changed || !reason.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/riders/coverage", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ riderId, previousAreas: saved, coverageAreas: selected, reason }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save coverage.");
      setSaved(result.coverageAreas);
      setSelected(result.coverageAreas);
      setReason("");
      setNotice({ message: "Service coverage saved." });
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : "Could not save coverage.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return <section className="card" aria-labelledby="rider-coverage-title" style={{ padding: 20, marginTop: 20 }}>
    <h2 id="rider-coverage-title">Service coverage</h2>
    <p>{options.filter(area => saved.includes(area.id)).map(area => area.name).join(", ")}</p>
    <details>
      <summary>Edit coverage</summary>
      <form onSubmit={save} style={{ display: "grid", gap: 12, marginTop: 12 }}>
        <fieldset disabled={busy} style={{ margin: 0, minWidth: 0 }}>
          <legend>Cities and municipalities</legend>
          <div style={{ maxHeight: 232, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))" }}>
            {options.map(({ id, name }) => {
              const checked = selected.includes(id);
              return <label key={id} style={{ minHeight: 48, display: "flex", alignItems: "center", gap: 8 }}>
                <input type="checkbox" checked={checked} disabled={checked && selected.length === 1}
                  onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(area => area !== id))} />
                {name}
              </label>;
            })}
          </div>
        </fieldset>
        <label style={{ display: "grid", gap: 4 }}>Reason for change
          <textarea value={reason} maxLength={500} required disabled={busy} onChange={event => setReason(event.target.value)} rows={2} />
        </label>
        <div><button className="btn" style={{ minHeight: 48 }} type="submit" disabled={busy || !changed || !reason.trim()}>{busy ? "Saving…" : "Save coverage"}</button></div>
        {notice && <p role={notice.error ? "alert" : "status"}>{notice.message}</p>}
      </form>
    </details>
  </section>;
}
