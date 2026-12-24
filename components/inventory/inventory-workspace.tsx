"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import styles from "./inventory-workspace.module.css";

type Product = {
  id: string;
  name: string;
  sku: string;
  unitOfMeasure: string;
  quantityScale: number;
  trackInventory: boolean;
  branchStock: string;
};

const MOVEMENT_TYPES = [
  { value: "OPENING", label: "Opening balance" },
  { value: "RECEIPT", label: "Stock received" },
  { value: "ADJUSTMENT_IN", label: "Increase adjustment" },
  { value: "ADJUSTMENT_OUT", label: "Decrease adjustment" },
  { value: "COUNT_VARIANCE", label: "Stock count variance" },
];

export function InventoryWorkspace({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState("");
  const [type, setType] = useState("RECEIPT");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadProducts() {
    setError("");
    try {
      const response = await fetch(`${base}/products`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load branch stock");
      const tracked = (data.products || []).filter((item: Product) => item.trackInventory);
      setProducts(tracked);
      setProductId((current) => current || tracked[0]?.id || "");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load branch stock");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetch(`${base}/products`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load branch stock");
        if (active) {
          const tracked = (data.products || []).filter((item: Product) => item.trackInventory);
          setProducts(tracked);
          setProductId((current) => current || tracked[0]?.id || "");
        }
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : "Unable to load branch stock");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [base]);

  const filtered = products.filter((item) => `${item.name} ${item.sku}`.toLowerCase().includes(search.trim().toLowerCase()));
  const selected = products.find((item) => item.id === productId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !productId) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/inventory/movements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          type,
          quantity: quantity.trim(),
          ...(unitCost.trim() ? { unitCost: unitCost.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to record stock movement");
      setQuantity(""); setUnitCost(""); setNote("");
      setNotice("Stock movement recorded. Branch balance has been refreshed.");
      await loadProducts();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to record stock movement");
    } finally { setSaving(false); }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <a className={styles.back} href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/products`}>← Product catalogue</a>
          <span className={styles.eyebrow}>BRANCH OPERATIONS</span>
          <h1>Inventory</h1>
          <p>Review current branch quantities and record receipts, opening balances and controlled adjustments.</p>
        </div>
        <div className={styles.metric}><strong>{products.length}</strong><span>tracked products</span></div>
      </header>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.notice} role="status">{notice}</div>}

      <div className={styles.layout}>
        <section className={styles.panel}>
          <div className={styles.panelHead}><div><span className={styles.eyebrow}>LIVE BRANCH BALANCES</span><h2>Stock on hand</h2></div></div>
          <input className={styles.search} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product or SKU" aria-label="Search stock" />
          {loading ? <p className={styles.empty}>Loading branch stock…</p> : filtered.length === 0 ? <p className={styles.empty}>No tracked products found in this branch.</p> : (
            <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>SKU</th><th>Unit</th><th>On hand</th></tr></thead><tbody>
              {filtered.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td className={styles.mono}>{item.sku}</td><td>{item.unitOfMeasure}</td><td className={styles.quantity}>{item.branchStock}</td></tr>)}
            </tbody></table></div>
          )}
          <p className={styles.footnote}>Balances are specific to this branch. Products without inventory tracking are excluded.</p>
        </section>

        <section className={styles.panel}>
          <span className={styles.eyebrow}>STOCK CONTROL</span><h2>Record movement</h2>
          <form className={styles.form} onSubmit={submit}>
            <label>Product<select required value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Select product</option>{products.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.sku}</option>)}</select></label>
            <label>Movement type<select value={type} onChange={(event) => setType(event.target.value)}>{MOVEMENT_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>{type === "COUNT_VARIANCE" ? "Signed quantity variance (+/-)" : "Quantity"}<input required inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder={selected ? `Quantity in ${selected.unitOfMeasure.toLowerCase()}` : "Enter quantity"} /></label>
            <label>Unit cost (KES, optional)<input inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} placeholder="0.00" /></label>
            <label>Note (optional)<textarea rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Supplier, stocktake reference or reason" /></label>
            <button disabled={saving || !products.length}>{saving ? "Recording movement…" : "Record stock movement"}</button>
          </form>
          <p className={styles.footnote}>The server enforces branch access, inventory.movement.create permission, quantity precision and non-negative resulting stock. Every movement is audited and protected by an idempotency key.</p>
        </section>
      </div>
    </main>
  );
}
