"use client";

import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./transfer-workspace.module.css";

type Branch = { id: string; name: string; code: string };
type Product = { id: string; name: string; sku: string; quantityScale: number; unitOfMeasure: string; quantity: string };
type Transfer = { id: string; reference: string; quantity: string; note: string | null; completedAt: string; sourceBranch: Branch; destinationBranch: Branch; product: { name: string; sku: string }; actorName: string; direction: "IN" | "OUT" };

export function TransferWorkspace({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => "/api/organizations/" + encodeURIComponent(organizationSlug) + "/branches/" + encodeURIComponent(branchId) + "/inventory/transfers", [organizationSlug, branchId]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [destination, setDestination] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load transfers");
      setBranches(data.branches || []); setProducts(data.products || []); setTransfers(data.transfers || []);
      setDestination(current => current && data.branches?.some((b: Branch) => b.id === current) ? current : data.branches?.[0]?.id || "");
      setProductId(current => current && data.products?.some((p: Product) => p.id === current) ? current : data.products?.[0]?.id || "");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load transfers"); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  const selected = products.find(p => p.id === productId);
  const canSubmit = Boolean(destination && productId && quantity.trim() && Number(quantity) > 0 && selected && Number(quantity) <= Number(selected.quantity));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destinationBranchId: destination, productId, quantity, note, idempotencyKey: crypto.randomUUID() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Transfer was not completed");
      setQuantity(""); setNote(""); setNotice("Transfer " + data.transfer.reference + " completed. Both branch balances and lot records were updated.");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Transfer was not completed"); }
    finally { setSaving(false); }
  }

  return <section className={styles.panel}>
    <div className={styles.heading}><div><span className={styles.eyebrow}>MULTI-BRANCH STOCK CONTROL</span><h2>Branch transfers</h2><p>Move available, unreserved stock between branches while preserving batch and expiry traceability.</p></div><button type="button" onClick={() => void load()} disabled={loading || saving}>Refresh</button></div>
    {error && <p className={styles.error} role="alert">{error}</p>}{notice && <p className={styles.notice} role="status">{notice}</p>}
    <form className={styles.form} onSubmit={submit}>
      <label>Destination branch<select value={destination} onChange={e => setDestination(e.target.value)} required><option value="">Choose branch</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name} · {b.code}</option>)}</select></label>
      <label>Product<select value={productId} onChange={e => { setProductId(e.target.value); setQuantity(""); }} required><option value="">Choose product</option>{products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
      <label>Quantity<input type="number" min="0" step={selected ? 1 / (10 ** selected.quantityScale) : "0.001"} value={quantity} onChange={e => setQuantity(e.target.value)} required placeholder="Enter transfer quantity" /></label>
      <label>Reason / reference<input maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="Optional transfer note" /></label>
      <div className={styles.formFooter}><span>{selected ? "Book balance: " + selected.quantity + " " + selected.unitOfMeasure.toLowerCase().replace(/_/g, " ") + ". Server checks lot expiry and online reservations before transfer." : "Select a product to see its current branch balance."}</span><button type="submit" disabled={saving || !canSubmit}>{saving ? "Transferring…" : "Complete transfer"}</button></div>
    </form>
    <div className={styles.historyHead}><h3>Recent branch transfers</h3><span>{transfers.length} records</span></div>
    {loading ? <p className={styles.empty}>Loading transfer history…</p> : transfers.length === 0 ? <p className={styles.empty}>No transfers recorded for this branch.</p> : <div className={styles.tableWrap}><table><thead><tr><th>Reference</th><th>Direction</th><th>Product</th><th>Quantity</th><th>Other branch</th><th>Completed</th></tr></thead><tbody>{transfers.map(t => <tr key={t.id}><td><strong>{t.reference}</strong><small>{t.actorName}</small></td><td><span className={t.direction === "IN" ? styles.in : styles.out}>{t.direction === "IN" ? "Received" : "Sent"}</span></td><td>{t.product.name}<small>{t.product.sku}</small></td><td>{t.quantity}</td><td>{t.direction === "IN" ? t.sourceBranch.name : t.destinationBranch.name}</td><td>{new Date(t.completedAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
    <p className={styles.footnote}>Transfers complete atomically: source and destination movements, balances, lot allocations and audit events are committed together. Users must be assigned to both branches and have transfer permission.</p>
  </section>;
}
