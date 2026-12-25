"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./inventory-admin.module.css";
import { ReorderMonitor } from "./reorder-monitor";
import { LotExpiryMonitor } from "./lot-expiry-monitor";
import { StocktakeWorkspace } from "./stocktake-workspace";
import { TransferWorkspace } from "./transfer-workspace";

type StockProduct = { id: string; name: string; sku: string; unitOfMeasure: string; quantityScale: number; quantity: string };
type Movement = { id: string; type: string; quantity: string; unitCost: string | null; note: string | null; createdAt: string; product: { id: string; name: string; sku: string; unitOfMeasure: string }; lotAllocations: { quantity: string; lotCode: string; expiryDate: string | null }[]; actorName: string };
type MovementType = "OPENING" | "RECEIPT" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT" | "COUNT_VARIANCE";
const TYPES: { value: MovementType; label: string; help: string }[] = [
  { value: "OPENING", label: "Opening balance", help: "Set initial stock by recording the starting quantity." },
  { value: "RECEIPT", label: "Stock received", help: "Add newly received stock." },
  { value: "ADJUSTMENT_IN", label: "Positive adjustment", help: "Increase stock after an approved correction." },
  { value: "ADJUSTMENT_OUT", label: "Negative adjustment", help: "Remove stock after an approved correction." },
  { value: "COUNT_VARIANCE", label: "Stock count variance", help: "Enter a signed difference: positive adds stock, negative removes stock." },
];

export function InventoryAdmin({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/inventory/movements`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<StockProduct[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [productId, setProductId] = useState("");
  const [type, setType] = useState<MovementType>("RECEIPT");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load branch inventory");
      setProducts(data.products || []);
      setMovements(data.movements || []);
      setProductId(current => current && data.products?.some((p: StockProduct) => p.id === current) ? current : data.products?.[0]?.id || "");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load branch inventory"); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter(p => !needle || p.name.toLowerCase().includes(needle) || p.sku.toLowerCase().includes(needle));
  }, [products, query]);
  const zeroStock = products.filter(p => Number(p.quantity) === 0).length;
  const selected = products.find(p => p.id === productId);
  const movementType = TYPES.find(item => item.value === type)!;

  async function submitMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        productId, type, quantity, idempotencyKey: crypto.randomUUID(),
        ...(unitCost.trim() ? { unitCost: unitCost.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}),
      }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Inventory movement was not recorded");
      setNotice("Stock movement recorded. The branch balance has been updated.");
      setQuantity(""); setUnitCost(""); setNote(""); setFormOpen(false); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Inventory movement was not recorded"); }
    finally { setSaving(false); }
  }

  return <main className={styles.page}>
    <header className={styles.header}><div><Link href="/" className={styles.back}>← Workspace overview</Link><p className={styles.eyebrow}>STOCK CONTROL</p><h1>Inventory</h1><p className={styles.subtitle}>Review this branch’s stock balances and record traceable stock movements.</p></div>
      <button type="button" className={styles.primary} onClick={() => { setFormOpen(open => !open); setError(""); }} disabled={products.length === 0}>{formOpen ? "Close movement form" : "+ Record movement"}</button>
    </header>
    {error && <div className={styles.error} role="alert">{error}</div>}{notice && <div className={styles.success} role="status">{notice}</div>}
    <section className={styles.metrics}>
      <article><span>Inventory-tracked products</span><strong>{loading ? "—" : products.length}</strong><small>Active products assigned to inventory</small></article>
      <article><span>Products with zero stock</span><strong>{loading ? "—" : zeroStock}</strong><small>At this branch, based on current balances</small></article>
      <article><span>Recent movements</span><strong>{loading ? "—" : movements.length}</strong><small>Latest 30 recorded movements</small></article>
    </section>
    <ReorderMonitor organizationSlug={organizationSlug} branchId={branchId} products={products} />
    <LotExpiryMonitor organizationSlug={organizationSlug} branchId={branchId} />
    <StocktakeWorkspace organizationSlug={organizationSlug} branchId={branchId} />
    <TransferWorkspace organizationSlug={organizationSlug} branchId={branchId} />
    {formOpen && <section className={styles.formPanel}><div className={styles.formHeading}><div><span className={styles.eyebrow}>CONTROLLED STOCK ENTRY</span><h2>Record inventory movement</h2></div></div>
      <form onSubmit={submitMovement} className={styles.form}><div className={styles.fields}>
        <label>Product *<select required value={productId} onChange={e => setProductId(e.target.value)}>{products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
        <label>Movement type *<select value={type} onChange={e => setType(e.target.value as MovementType)}>{TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>{type === "COUNT_VARIANCE" ? "Signed quantity difference *" : "Quantity *"}<input required type="number" step={selected ? 1 / (10 ** selected.quantityScale) : "0.001"} value={quantity} onChange={e => setQuantity(e.target.value)} placeholder={type === "COUNT_VARIANCE" ? "e.g. -2 or 5" : "Enter quantity"} /></label>
        <label>Unit cost (KES)<input type="number" min="0" step="0.01" value={unitCost} onChange={e => setUnitCost(e.target.value)} placeholder="Optional" /></label>
      </div><p className={styles.hint}>{movementType.help}{selected ? ` Unit: ${selected.unitOfMeasure.toLowerCase().replace(/_/g, " ")}. Current balance: ${selected.quantity}.` : ""}</p>
        <label className={styles.note}>Reason / reference note<textarea maxLength={500} rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Record the reason, delivery reference or stock count reference." /></label>
        <div className={styles.formActions}><button type="button" className={styles.secondary} onClick={() => setFormOpen(false)} disabled={saving}>Cancel</button><button type="submit" className={styles.primary} disabled={saving || !productId || !quantity.trim()}>{saving ? "Recording…" : "Record movement"}</button></div>
      </form></section>}
    <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>BRANCH STOCK</span><h2>Current balances <span>{products.length}</span></h2></div><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search product or SKU…" aria-label="Search stock" /></div>
      {loading ? <div className={styles.empty}>Loading branch stock…</div> : filtered.length === 0 ? <div className={styles.empty}>{products.length ? "No stock items match your search." : "No inventory-tracked products are configured for this branch."}</div> :
      <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>SKU</th><th>Unit</th><th>Available stock</th><th>Action</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td><strong>{p.name}</strong></td><td className={styles.sku}>{p.sku}</td><td>{p.unitOfMeasure.replace(/_/g, " ")}</td><td><strong className={Number(p.quantity) === 0 ? styles.zero : styles.balance}>{Number(p.quantity).toLocaleString("en-KE", { maximumFractionDigits: 3 })}</strong></td><td><button type="button" className={styles.textButton} onClick={() => { setProductId(p.id); setFormOpen(true); setError(""); }}>Adjust stock</button></td></tr>)}</tbody></table></div>}
    </section>
    <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>AUDITABLE STOCK HISTORY</span><h2>Recent movements</h2></div><button type="button" className={styles.secondary} onClick={() => { setLoading(true); void load(); }} disabled={loading}>↻ Refresh</button></div>
      {loading ? <div className={styles.empty}>Loading movement history…</div> : movements.length === 0 ? <div className={styles.empty}>No inventory movements have been recorded for this branch.</div> :
      <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Product</th><th>Movement</th><th>Quantity</th><th>Recorded by</th><th>Note</th></tr></thead><tbody>{movements.map(m => <tr key={m.id}><td>{new Date(m.createdAt).toLocaleString()}</td><td><strong>{m.product.name}</strong><small>{m.product.sku}</small></td><td>{m.type.replace(/_/g, " ").toLowerCase()}</td><td className={Number(m.quantity) < 0 ? styles.negative : styles.balance}>{m.quantity}</td><td>{m.actorName}</td><td>{m.note || "—"}{m.lotAllocations?.length > 0 && <small>{m.lotAllocations.map(a => a.lotCode + " (" + a.quantity + ")").join(", ")}</small>}</td></tr>)}</tbody></table></div>}
    </section>
    <p className={styles.footnote}>Every movement is recorded against this organization and branch, updates the stock balance transactionally, and is protected by server-side permissions and idempotency controls. Negative stock is rejected.</p>
  </main>;
}
