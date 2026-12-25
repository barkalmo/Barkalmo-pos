"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import styles from "./warehouse-workspace.module.css";

type WarehouseOption = { id: string; name: string; code: string; status: string };
type CountLine = { id: string; lotCode: string; expectedQuantity: string; countedQuantity: string | null; variance: string | null; note: string | null; product: { name: string; sku: string; quantityScale: number; unitOfMeasure: string } };
type CountSession = { id: string; reference: string; status: string; warehouse: WarehouseOption; createdAt: string; lineCount: number; countedLineCount: number; varianceLineCount: number };

export function WarehouseStocktakeWorkspace({ endpoint, warehouses }: { endpoint: string; warehouses: WarehouseOption[] }) {
  const countsEndpoint = endpoint.slice(0, -"/warehouses".length) + "/warehouse-counts";
  const [sessions, setSessions] = useState<CountSession[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [note, setNote] = useState("");
  const [activeId, setActiveId] = useState("");
  const [lines, setLines] = useState<CountLine[]>([]);
  const [status, setStatus] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSessions = useCallback(async () => {
    const response = await fetch(`${countsEndpoint}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load warehouse counts");
    setSessions(data.sessions || []);
  }, [countsEndpoint]);

  const loadSession = useCallback(async (id: string) => {
    const response = await fetch(`${countsEndpoint}/${encodeURIComponent(id)}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load stocktake");
    setActiveId(id);
    setLines(data.session.lines.map((line: CountLine) => ({ ...line, countedQuantity: line.countedQuantity ?? "" })));
    setStatus(data.session.status);
    setReference(data.session.reference);
  }, [countsEndpoint]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(countsEndpoint, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load warehouse counts");
        return data;
      })
      .then(data => setSessions(data.sessions || []))
      .catch(error => {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Unable to load stocktakes");
      });
    return () => controller.abort();
  }, [countsEndpoint]);

  async function createSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${countsEndpoint}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ warehouseId, ...(note ? { note } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not open stocktake");
      setNote(""); await loadSessions(); await loadSession(data.session.id);
      setNotice("Warehouse lot count opened. Record the physical quantity for every listed lot.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open stocktake"); }
    finally { setBusy(false); }
  }

  function updateLine(id: string, value: string) {
    setLines(current => current.map(line => line.id === id ? { ...line, countedQuantity: value } : line));
  }

  async function saveCounts() {
    setBusy(true); setError(""); setNotice("");
    try {
      const payload = lines.map(line => ({ lineId: line.id, countedQuantity: line.countedQuantity ?? "", ...(line.note ? { note: line.note } : {}) }));
      const response = await fetch(`${countsEndpoint}/${encodeURIComponent(activeId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "count", lines: payload }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save counts");
      await loadSession(activeId); setNotice("Lot counts saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save counts"); }
    finally { setBusy(false); }
  }

  async function submitCounts() {
    setBusy(true); setError(""); setNotice("");
    try {
      const saveResponse = await fetch(`${countsEndpoint}/${encodeURIComponent(activeId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "count", lines: lines.map(line => ({ lineId: line.id, countedQuantity: line.countedQuantity ?? "", ...(line.note ? { note: line.note } : {}) })) }) });
      const saveData = await saveResponse.json();
      if (!saveResponse.ok) throw new Error(saveData.error || "Could not save counts");
      const response = await fetch(`${countsEndpoint}/${encodeURIComponent(activeId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "submit" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not submit stocktake");
      await loadSession(activeId); await loadSessions(); setNotice("Stocktake submitted for approval.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit stocktake"); }
    finally { setBusy(false); }
  }

  async function approve() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${countsEndpoint}/${encodeURIComponent(activeId)}/approve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not approve stocktake");
      await loadSession(activeId); await loadSessions(); setNotice("Approved. Warehouse lots and aggregate balances have been reconciled.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not approve stocktake"); }
    finally { setBusy(false); }
  }

  const counted = lines.filter(line => line.countedQuantity !== null && line.countedQuantity !== "").length;
  return <section className={styles.panel}>
    <div className={styles.heading}><div><p className={styles.eyebrow}>WAREHOUSE CONTROL</p><h2>Warehouse stocktaking</h2><p className={styles.subtitle}>Count each batch separately. Approval reconciles lot balances and warehouse totals without changing branch inventory.</p></div></div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <form className={styles.createForm} onSubmit={createSession}>
      <label>Active warehouse<select required value={warehouseId} onChange={e => setWarehouseId(e.target.value)}><option value="">Choose warehouse</option>{warehouses.filter(w => w.status === "ACTIVE").map(w => <option key={w.id} value={w.id}>{w.name} · {w.code}</option>)}</select></label>
      <label>Count note<input maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="Optional count instructions" /></label>
      <button className={styles.primary} disabled={busy || !warehouseId}>Open lot count</button>
    </form>
    {sessions.length > 0 && <div className={styles.directory}>{sessions.map(session => <button key={session.id} type="button" onClick={() => void loadSession(session.id).catch(e => setError(e.message))} className={activeId === session.id ? styles.selected : styles.warehouseCard}>
      <span><strong>{session.reference}</strong><small>{session.warehouse.name} · {session.status.toLowerCase()} · {session.countedLineCount}/{session.lineCount} lots counted</small></span><b>{session.varianceLineCount} variances</b>
    </button>)}</div>}
    {activeId && <div style={{ marginTop: 20 }}>
      <div className={styles.heading}><div><h3>{reference}</h3><p className={styles.subtitle}>Status: {status.toLowerCase()} · {counted}/{lines.length} lots entered</p></div></div>
      {lines.length === 0 ? <p className={styles.empty}>No lot lines in this count.</p> : <div className={styles.tableWrap}><table><thead><tr><th>Product / SKU</th><th>Lot</th><th>Expected</th><th>Physical count</th><th>Variance</th></tr></thead><tbody>{lines.map(line => {
        const value = line.countedQuantity ?? "";
        const variance = value === "" ? null : Number(value) - Number(line.expectedQuantity);
        return <tr key={line.id}><td>{line.product.name}<small style={{ display: "block" }}>{line.product.sku}</small></td><td>{line.lotCode}</td><td>{line.expectedQuantity} {line.product.unitOfMeasure.toLowerCase()}</td><td>{status === "counting" || status === "COUNTING" ? <input aria-label={`Count for ${line.product.name}, lot ${line.lotCode}`} type="number" min="0" step={1 / (10 ** line.product.quantityScale)} value={value} onChange={e => updateLine(line.id, e.target.value)} /> : value}</td><td>{variance === null ? "—" : variance.toLocaleString(undefined, { maximumFractionDigits: 3 })}</td></tr>;
      })}</tbody></table></div>}
      {status === "COUNTING" ? <div className={styles.actions}><span>Every lot must be counted before submission. Approval is a separate controlled step.</span><button type="button" className={styles.secondary} disabled={busy || counted !== lines.length} onClick={() => void saveCounts()}>Save counts</button><button type="button" className={styles.primary} disabled={busy || counted !== lines.length} onClick={() => void submitCounts()}>Submit for approval</button></div> : status === "SUBMITTED" ? <div className={styles.actions}><span>Review the variances before applying them.</span><button type="button" className={styles.primary} disabled={busy} onClick={() => void approve()}>Approve adjustments</button></div> : <p className={styles.notice}>Approved stocktake. Movement history records each non-zero lot variance.</p>}
    </div>}
  </section>;
}
