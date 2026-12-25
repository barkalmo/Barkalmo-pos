"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./cashout.module.css";

type Movement = { id: string; type: "PAID_IN" | "PAID_OUT"; amount: string; reason: string; reference: string | null; createdAt: string };
type Shift = { id: string; openingFloat: string; openedAt: string; movements: Movement[] };
type Totals = { cashSales: string; nonCash: { method: string; amount: string }[]; paidIn: string; paidOut: string; expectedCash: string };
type CloseResult = { expectedCash: string; countedCash: string; variance: string; cashSales: string };
type ShiftHistory = { id: string; openedAt: string; closedAt: string | null; openingFloat: string; countedCash: string | null; expectedCash: string | null; variance: string | null; closingNote: string | null };
const money = (v: string | number) => Number(v).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (v: string) => new Date(v).toLocaleString();

export function Cashout({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/cashout`, [organizationSlug, branchId]);
  const [shift, setShift] = useState<Shift | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [history, setHistory] = useState<ShiftHistory[]>([]);
  const [openingFloat, setOpeningFloat] = useState("0.00");
  const [openingNote, setOpeningNote] = useState("");
  const [movementType, setMovementType] = useState<"PAID_IN" | "PAID_OUT">("PAID_OUT");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementReason, setMovementReason] = useState("");
  const [movementReference, setMovementReference] = useState("");
  const [countedCash, setCountedCash] = useState("");
  const [closingNote, setClosingNote] = useState("");
  const [closed, setClosed] = useState<CloseResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load cashout");
      setShift(data.shift);
      setTotals(data.totals);
      setHistory(Array.isArray(data.history) ? data.history : []);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load cashout"); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>, payload: Record<string, string>, success: string) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Cashout action failed");
      if (payload.action === "close") { setClosed(data.closed); setShift(null); setTotals(null); }
      setNotice(success);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Cashout action failed"); }
    finally { setSaving(false); }
  }

  const expected = totals?.expectedCash ?? "0";
  const variance = countedCash.trim() && totals ? Number(countedCash) - Number(expected) : null;

  return <main className={styles.page}>
    <header className={styles.header}>
      <div><div className={styles.links}><Link href="/" className={styles.back}>← Workspace overview</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`} className={styles.back}>Open POS checkout →</Link></div><p className={styles.eyebrow}>FRONT OFFICE / CASH CONTROL</p><h1>Cashout</h1><p className={styles.subtitle}>Open your till, track cash movements and reconcile the drawer before closing your shift.</p></div>
      <span className={shift ? styles.openTag : styles.closedTag}>{loading ? "Loading…" : shift ? "Shift open" : "No open shift"}</span>
    </header>
    {error && <div className={styles.error} role="alert">{error}</div>}
    {notice && <div className={styles.notice} role="status">{notice}</div>}
    {loading ? <section className={styles.panel}>Loading cashier shift…</section> : null}
    {!loading && !shift && !closed && <section className={styles.panel}>
      <span className={styles.eyebrow}>START OF SHIFT</span><h2>Open cashier shift</h2><p className={styles.help}>Record the cash float placed in the drawer. Your POS sales will be assigned to this shift.</p>
      <form className={styles.form} onSubmit={(e) => submit(e, { action: "open", openingFloat, note: openingNote }, "Cashier shift opened.")}>
        <label>Opening float (KES)<input required inputMode="decimal" pattern="\d+(\.\d{1,2})?" value={openingFloat} onChange={e => setOpeningFloat(e.target.value)} /></label>
        <label>Opening note (optional)<input maxLength={300} value={openingNote} onChange={e => setOpeningNote(e.target.value)} placeholder="Till number or handover note" /></label>
        <button className={styles.primary} disabled={saving}>{saving ? "Opening…" : "Open shift"}</button>
      </form>
    </section>}
    {shift && totals && <>
      <section className={styles.metrics}>
        <article><span>Opening float</span><strong>KES {money(shift.openingFloat)}</strong><small>Opened {fmt(shift.openedAt)}</small></article>
        <article><span>Cash sales</span><strong>KES {money(totals.cashSales)}</strong><small>Completed POS sales assigned to this shift</small></article>
        <article><span>Cash paid in</span><strong>KES {money(totals.paidIn)}</strong><small>Recorded till additions</small></article>
        <article><span>Cash paid out</span><strong>KES {money(totals.paidOut)}</strong><small>Recorded till removals</small></article>
      </section>
      <section className={styles.panel}>
        <div className={styles.panelHead}><div><span className={styles.eyebrow}>LIVE DRAWER POSITION</span><h2>Expected cash</h2></div><strong className={styles.expected}>KES {money(expected)}</strong></div>
        <p className={styles.help}>Opening float + cash sales + paid in − paid out. Card, mobile money and bank-transfer payments are tracked separately and are not included in drawer cash.</p>
        {totals.nonCash.length > 0 && <div className={styles.nonCash}>{totals.nonCash.map(item => <div key={item.method}><span>{item.method.replace(/_/g, " ")}</span><strong>KES {money(item.amount)}</strong></div>)}</div>}
      </section>
      <div className={styles.columns}>
        <section className={styles.panel}><span className={styles.eyebrow}>TILL MOVEMENT</span><h2>Record cash in / out</h2>
          <form className={styles.form} onSubmit={(e) => submit(e, { action: "movement", type: movementType, amount: movementAmount, reason: movementReason, reference: movementReference }, "Cash movement recorded.")}>
            <label>Movement type<select value={movementType} onChange={e => setMovementType(e.target.value as "PAID_IN" | "PAID_OUT")}><option value="PAID_OUT">Cash paid out</option><option value="PAID_IN">Cash paid in</option></select></label>
            <label>Amount (KES)<input required inputMode="decimal" pattern="\d+(\.\d{1,2})?" value={movementAmount} onChange={e => setMovementAmount(e.target.value)} /></label>
            <label>Reason *<input required maxLength={300} value={movementReason} onChange={e => setMovementReason(e.target.value)} placeholder="e.g. approved petty cash" /></label>
            <label>Reference (optional)<input maxLength={120} value={movementReference} onChange={e => setMovementReference(e.target.value)} /></label>
            <button className={styles.secondary} disabled={saving}>{saving ? "Saving…" : "Record movement"}</button>
          </form>
        </section>
        <section className={styles.panel}><span className={styles.eyebrow}>END OF SHIFT</span><h2>Count and close till</h2><p className={styles.help}>Count the physical cash in the drawer, then compare it with the expected balance.</p>
          <form className={styles.form} onSubmit={(e) => submit(e, { action: "close", countedCash, note: closingNote }, "Cashier shift closed and reconciled.")}>
            <label>Physical cash counted (KES)<input required inputMode="decimal" pattern="\d+(\.\d{1,2})?" value={countedCash} onChange={e => setCountedCash(e.target.value)} /></label>
            {variance !== null && Number.isFinite(variance) && <div className={styles.variance}><span>Estimated difference</span><strong>{variance < 0 ? "Short" : variance > 0 ? "Over" : "Balanced"} · KES {money(Math.abs(variance))}</strong></div>}
            <label>Closing note (optional)<textarea rows={3} maxLength={500} value={closingNote} onChange={e => setClosingNote(e.target.value)} placeholder="Explain any difference or handover details." /></label>
            <button className={styles.danger} disabled={saving || !countedCash.trim()}>{saving ? "Closing…" : "Close cashier shift"}</button>
          </form>
        </section>
      </div>
      <section className={styles.panel}><span className={styles.eyebrow}>SHIFT AUDIT</span><h2>Cash movements</h2>
        {shift.movements.length === 0 ? <p className={styles.help}>No cash movements recorded for this shift.</p> : <div className={styles.table}><table><thead><tr><th>Time</th><th>Type</th><th>Reason</th><th>Reference</th><th>Amount</th></tr></thead><tbody>{shift.movements.map(m => <tr key={m.id}><td>{fmt(m.createdAt)}</td><td>{m.type.replace("_", " ")}</td><td>{m.reason}</td><td>{m.reference || "—"}</td><td>KES {money(m.amount)}</td></tr>)}</tbody></table></div>}
      </section>
    </>}
    {closed && <section className={styles.panel}><span className={styles.eyebrow}>SHIFT CLOSED</span><h2>Cash reconciliation result</h2><div className={styles.closeGrid}><div><span>Cash sales</span><strong>KES {money(closed.cashSales)}</strong></div><div><span>Expected cash</span><strong>KES {money(closed.expectedCash)}</strong></div><div><span>Counted cash</span><strong>KES {money(closed.countedCash)}</strong></div><div><span>Difference</span><strong>{Number(closed.variance) < 0 ? "Short" : Number(closed.variance) > 0 ? "Over" : "Balanced"} · KES {money(Math.abs(Number(closed.variance)))}</strong></div></div><button className={styles.primary} onClick={() => { setClosed(null); setOpeningFloat("0.00"); setCountedCash(""); setOpeningNote(""); setClosingNote(""); setNotice(""); }}>Start another shift</button></section>}
    {history.length > 0 && <section className={styles.panel}><span className={styles.eyebrow}>CASH CONTROL / AUDIT TRAIL</span><h2>Recent closed shifts</h2><p className={styles.help}>Your 10 most recently closed shifts for this branch.</p><div className={styles.table}><table><thead><tr><th>Opened</th><th>Closed</th><th>Opening float</th><th>Expected</th><th>Counted</th><th>Variance</th></tr></thead><tbody>{history.map(item => <tr key={item.id}><td>{fmt(item.openedAt)}</td><td>{item.closedAt ? fmt(item.closedAt) : "—"}</td><td>KES {money(item.openingFloat)}</td><td>{item.expectedCash === null ? "—" : `KES ${money(item.expectedCash)}`}</td><td>{item.countedCash === null ? "—" : `KES ${money(item.countedCash)}`}</td><td>{item.variance === null ? "—" : `${Number(item.variance) < 0 ? "Short" : Number(item.variance) > 0 ? "Over" : "Balanced"} · KES ${money(Math.abs(Number(item.variance)))}`}</td></tr>)}</tbody></table></div></section>}
  </main>;
}
