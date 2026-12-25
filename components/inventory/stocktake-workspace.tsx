"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./stocktake-workspace.module.css";

type Session = { id: string; reference: string; status: string; note: string | null; createdAt: string; createdBy: string; lineCount: number; countedLineCount: number; varianceLineCount: number };
type Line = { id: string; product: { id: string; name: string; sku: string; unitOfMeasure: string; quantityScale: number }; expectedQuantity: string; countedQuantity: string | null; variance: string | null; note: string | null };
type Detail = { id: string; reference: string; status: string; note: string | null; createdAt: string; createdBy: string; lines: Line[] };

export function StocktakeWorkspace({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const root = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/inventory/counts`, [organizationSlug, branchId]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadSessions = useCallback(async () => {
    const response = await fetch(root, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load stocktakes");
    setSessions(data.sessions || []);
  }, [root]);

  const loadDetail = useCallback(async (id: string) => {
    const response = await fetch(`${root}/${encodeURIComponent(id)}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load stocktake");
    const detail = data.session as Detail;
    setSelected(detail);
    setCounts(Object.fromEntries(detail.lines.map(line => [line.id, line.countedQuantity ?? ""])));
  }, [root]);

  const selectedId = selected?.id;
  const refresh = useCallback(async () => {
    setError("");
    try {
      await loadSessions();
      if (selectedId) await loadDetail(selectedId);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to refresh stocktakes"); }
    finally { setLoading(false); }
  }, [loadDetail, loadSessions, selectedId]);
  useEffect(() => { const timer = window.setTimeout(() => { void refresh(); }, 0); return () => window.clearTimeout(timer); }, [refresh]);

  async function createSession() {
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch(root, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to start stocktake");
      setNote(""); await loadSessions(); await loadDetail(data.session.id);
      setMessage("Stocktake started. Record a physical count for each listed product.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to start stocktake"); }
    finally { setSaving(false); }
  }

  async function saveLine(line: Line) {
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch(`${root}/${selected!.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lineId: line.id, countedQuantity: counts[line.id] ?? "", note: line.note ?? "" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save count");
      await loadDetail(selected!.id); await loadSessions(); setMessage(`Count saved for ${line.product.name}.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to save count"); }
    finally { setSaving(false); }
  }

  async function action(path = "") {
    if (!selected) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch(`${root}/${selected.id}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Stocktake action failed");
      await loadDetail(selected.id); await loadSessions();
      setMessage(path ? "Stocktake approved. Inventory balances and lot allocations were updated." : "Stocktake submitted for approval.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Stocktake action failed"); }
    finally { setSaving(false); }
  }

  return <section className={styles.panel}>
    <div className={styles.heading}><div><span className={styles.eyebrow}>PHYSICAL INVENTORY CONTROL</span><h2>Stocktaking</h2><p>Capture a physical count, submit variances and apply approved adjustments with lot traceability.</p></div><button type="button" onClick={() => void refresh()} disabled={loading || saving}>Refresh</button></div>
    {error && <p className={styles.error} role="alert">{error}</p>}{message && <p className={styles.message} role="status">{message}</p>}
    <div className={styles.start}><label>Session note <input value={note} onChange={e => setNote(e.target.value)} maxLength={500} placeholder="e.g. End-of-month shelf count" /></label><button type="button" onClick={() => void createSession()} disabled={saving}>{saving ? "Working…" : "Start stocktake"}</button></div>
    <div className={styles.columns}>
      <div className={styles.sessions}><h3>Recent sessions</h3>{loading ? <p>Loading sessions…</p> : sessions.length === 0 ? <p>No stocktake sessions yet.</p> : sessions.map(session => <button type="button" key={session.id} className={selected?.id === session.id ? styles.active : ""} onClick={() => void loadDetail(session.id)}><strong>{session.reference}</strong><span>{session.status.replace(/_/g, " ")} · {session.countedLineCount}/{session.lineCount} counted</span><small>{new Date(session.createdAt).toLocaleString()}</small></button>)}</div>
      <div className={styles.detail}>{!selected ? <p>Select a session or start a new stocktake.</p> : <>
        <div className={styles.detailHead}><div><h3>{selected.reference}</h3><span>{selected.status.replace(/_/g, " ")}</span></div>{selected.status === "COUNTING" && <button type="button" onClick={() => void action()} disabled={saving || selected.lines.some(line => !line.countedQuantity)}>Submit count</button>}{selected.status === "SUBMITTED" && <button type="button" onClick={() => void action("/approve")} disabled={saving}>Approve & apply variances</button>}</div>
        <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>Book qty</th><th>Physical count</th><th>Variance</th><th></th></tr></thead><tbody>{selected.lines.map(line => <tr key={line.id}><td><strong>{line.product.name}</strong><small>{line.product.sku}</small></td><td>{line.expectedQuantity}</td><td>{selected.status === "COUNTING" ? <input aria-label={`Count for ${line.product.name}`} type="number" min="0" step={1 / (10 ** line.product.quantityScale)} value={counts[line.id] ?? ""} onChange={e => setCounts(current => ({ ...current, [line.id]: e.target.value }))} /> : line.countedQuantity ?? "—"}</td><td>{line.variance ?? "—"}</td><td>{selected.status === "COUNTING" && <button type="button" onClick={() => void saveLine(line)} disabled={saving || !counts[line.id]?.trim()}>Save</button>}</td></tr>)}</tbody></table></div>
        {selected.status === "SUBMITTED" && <p className={styles.warning}>Approval is blocked if branch stock changed after this count began. This prevents stale counts from overwriting later sales or receipts.</p>}
      </>}</div>
    </div>
  </section>;
}
