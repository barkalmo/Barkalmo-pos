"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./warehouse-workspace.module.css";
import { WarehousePurchaseOrderReceiving } from "./warehouse-purchase-order-receiving";
import { WarehouseStocktakeWorkspace } from "./warehouse-stocktake-workspace";

type Product = { id: string; name: string; sku: string; quantityScale: number; unitOfMeasure: string };
type Balance = { product: Product; quantity: string };
type WarehouseLot = { id: string; lotCode: string; sourceLotCode: string | null; purchaseOrderId: string | null; purchaseOrderLineId: string | null; expiryDate: string | null; receivedQuantity: string; remainingQuantity: string; unitCost: string | null; receivedAt: string; product: { id: string; name: string; sku: string; unitOfMeasure: string } };
type Movement = { id: string; type: "RECEIPT" | "DISPATCH" | "COUNT_VARIANCE"; quantity: string; reference: string | null; note: string | null; createdAt: string; product: { name: string; sku: string }; actorName: string };
type Warehouse = { id: string; code: string; name: string; status: string; lotCount: number; balances: Balance[]; lots: WarehouseLot[]; movements: Movement[] };
type DestinationWarehouse = { id: string; branchId: string; code: string; name: string; branch: { name: string; code: string } };

export function WarehouseWorkspace({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/warehouses`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [destinationWarehouses, setDestinationWarehouses] = useState<DestinationWarehouse[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [type, setType] = useState<"RECEIPT" | "DISPATCH">("RECEIPT");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [lotCode, setLotCode] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [destinationWarehouseId, setDestinationWarehouseId] = useState("");
  const [transferProductId, setTransferProductId] = useState("");
  const [transferQuantity, setTransferQuantity] = useState("");
  const [transferReference, setTransferReference] = useState("");
  const [transferNote, setTransferNote] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [response, destinationsResponse] = await Promise.all([
        fetch(endpoint, { cache: "no-store" }),
        fetch(`${endpoint}/destinations`, { cache: "no-store" }),
      ]);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load warehouses");
      const destinationsData = destinationsResponse.ok ? await destinationsResponse.json() : { warehouses: [] };
      setProducts(data.products || []);
      setWarehouses(data.warehouses || []);
      setDestinationWarehouses(destinationsData.warehouses || []);
      setSelectedId(current => data.warehouses?.some((w: Warehouse) => w.id === current) ? current : data.warehouses?.[0]?.id || "");
      setProductId(current => current && data.products?.some((p: Product) => p.id === current) ? current : data.products?.[0]?.id || "");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load warehouses"); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const selected = warehouses.find(w => w.id === selectedId);
  const selectedProduct = products.find(p => p.id === productId);
  const totalItems = selected?.balances.length ?? 0;
  const transferDestinations = destinationWarehouses.filter(w => w.id !== selectedId);
  const transferProduct = products.find(p => p.id === transferProductId);

  async function createWarehouse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, code }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Warehouse could not be created");
      setName(""); setCode(""); setNotice("Warehouse created."); await load(); setSelectedId(data.warehouse.id);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Warehouse could not be created"); }
    finally { setSaving(false); }
  }

  async function updateWarehouseStatus() {
    if (!selected) return;
    const nextStatus = selected.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    if (nextStatus === "INACTIVE" && !window.confirm("Deactivate this warehouse? It must have no available stock. Historical movements and lot records will be preserved.")) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ warehouseId: selected.id, status: nextStatus }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Warehouse status could not be updated");
      setNotice(nextStatus === "ACTIVE" ? "Warehouse activated." : "Warehouse deactivated. Historical records are preserved.");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Warehouse status could not be updated"); }
    finally { setSaving(false); }
  }

  async function recordMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(selected.id)}/movements`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        type, productId, quantity, idempotencyKey: crypto.randomUUID(),
        ...(type === "RECEIPT" ? { lotCode, ...(expiryDate ? { expiryDate } : {}), ...(unitCost ? { unitCost } : {}) } : {}),
        ...(reference ? { reference } : {}), ...(note ? { note } : {}),
      }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Warehouse movement could not be recorded");
      setNotice(type === "RECEIPT" ? "Receipt recorded. Stock is now held in the warehouse." : "Dispatch recorded. Stock has been added to this branch's inventory.");
      setQuantity(""); setLotCode(""); setExpiryDate(""); setUnitCost(""); setReference(""); setNote("");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Warehouse movement could not be recorded"); }
    finally { setSaving(false); }
  }

  async function transferStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(selected.id)}/transfers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destinationWarehouseId, productId: transferProductId, quantity: transferQuantity, idempotencyKey: crypto.randomUUID(), ...(transferReference ? { reference: transferReference } : {}), ...(transferNote ? { note: transferNote } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Warehouse transfer could not be completed");
      setNotice(`Transfer completed. Dispatch ${data.transfer.dispatchId} recorded${data.transfer.receiptId ? ` and receipt ${data.transfer.receiptId} recorded` : ""}.`);
      setTransferQuantity(""); setTransferReference(""); setTransferNote("");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Warehouse transfer could not be completed"); }
    finally { setSaving(false); }
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <div><Link href="/" className={styles.back}>← Workspace overview</Link><p className={styles.eyebrow}>STORAGE & STOCK CUSTODY</p><h1>Warehouses</h1><p className={styles.subtitle}>Receive stock into dedicated warehouse custody, track lots and expiry, then dispatch stock into this branch’s live inventory.</p></div>
    </header>
    {error && <div className={styles.error} role="alert">{error}</div>}
    {notice && <div className={styles.notice} role="status">{notice}</div>}
    <WarehousePurchaseOrderReceiving endpoint={endpoint} warehouses={warehouses} />
    <WarehouseStocktakeWorkspace endpoint={endpoint} warehouses={warehouses} />
    <section className={styles.metrics}>
      <article><span>Warehouses</span><strong>{loading ? "—" : warehouses.length}</strong></article>
      <article><span>Products stocked</span><strong>{loading ? "—" : totalItems}</strong><small>Selected warehouse</small></article>
      <article><span>Lot records</span><strong>{loading ? "—" : selected?.lotCount ?? 0}</strong><small>Selected warehouse</small></article>
    </section>
    <section className={styles.panel}>
      <div className={styles.heading}><div><p className={styles.eyebrow}>WAREHOUSE DIRECTORY</p><h2>Create a storage location</h2></div></div>
      <form className={styles.createForm} onSubmit={createWarehouse}>
        <label>Warehouse name<input required minLength={2} maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder="Main storage" /></label>
        <label>Unique code<input required minLength={2} maxLength={20} value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="WH-MAIN" /></label>
        <button className={styles.primary} disabled={saving}>{saving ? "Saving…" : "Create warehouse"}</button>
      </form>
      {loading ? <p className={styles.empty}>Loading warehouses…</p> : warehouses.length === 0 ? <p className={styles.empty}>No warehouse has been created for this branch yet.</p> :
        <div className={styles.directory}>{warehouses.map(w => <button type="button" key={w.id} onClick={() => setSelectedId(w.id)} className={selectedId === w.id ? styles.selected : styles.warehouseCard}>
          <span><strong>{w.name}</strong><small>{w.code} · {w.status.toLowerCase()}</small></span><b>{w.balances.length} products</b>
        </button>)}</div>}
    </section>
    {selected && <section className={styles.panel}>
      <div className={styles.heading}><div><p className={styles.eyebrow}>STOCK CUSTODY</p><h2>{selected.name} <small>{selected.code}</small></h2><p className={styles.subtitle}>Status: {selected.status.toLowerCase()}</p></div><button type="button" className={styles.secondary} onClick={updateWarehouseStatus} disabled={saving}>{saving ? "Saving…" : selected.status === "ACTIVE" ? "Deactivate warehouse" : "Activate warehouse"}</button></div>
      <form className={styles.movementForm} onSubmit={recordMovement}>
        <div className={styles.fields}>
          <label>Movement *<select value={type} onChange={e => setType(e.target.value as "RECEIPT" | "DISPATCH")}><option value="RECEIPT">Receive into warehouse</option><option value="DISPATCH">Dispatch to branch inventory</option></select></label>
          <label>Product *<select required value={productId} onChange={e => setProductId(e.target.value)}>{products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
          <label>Quantity *<input required type="number" min="0.001" step={selectedProduct ? 1 / (10 ** selectedProduct.quantityScale) : "0.001"} value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="Enter quantity" /></label>
          {type === "RECEIPT" && <>
            <label>Lot / batch code *<input required maxLength={80} value={lotCode} onChange={e => setLotCode(e.target.value)} placeholder="LOT-2026-001" /></label>
            <label>Expiry date<input type="date" value={expiryDate} onChange={e => setExpiryDate(e.target.value)} /></label>
            <label>Unit cost<input type="number" min="0" step="0.01" value={unitCost} onChange={e => setUnitCost(e.target.value)} placeholder="Optional" /></label>
          </>}
          <label>Supplier / dispatch reference<input maxLength={100} value={reference} onChange={e => setReference(e.target.value)} placeholder="Delivery note or dispatch ref" /></label>
        </div>
        <label className={styles.note}>Notes<textarea rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="Optional receiving or dispatch note" /></label>
        <div className={styles.actions}><span>{type === "RECEIPT" ? "Requires purchasing.manage. Receipt lots remain separate from branch sale stock." : "Requires inventory.transfer. Dispatch adds stock to this branch and preserves lot expiry lineage."}</span><button className={styles.primary} disabled={saving || !productId || !quantity}>{saving ? "Recording…" : type === "RECEIPT" ? "Record receipt" : "Dispatch to branch"}</button></div>
      </form>
    </section>}
    {selected && <section className={styles.panel}>
      <div className={styles.heading}><div><p className={styles.eyebrow}>INTERNAL STOCK MOVEMENT</p><h2>Transfer to another warehouse</h2></div></div>
      {transferDestinations.length === 0 ? <p className={styles.empty}>No other active warehouse is available in your assigned branches. Transfers are permission-controlled and preserve lot lineage.</p> : <form className={styles.movementForm} onSubmit={transferStock}>
        <div className={styles.fields}>
          <label>Destination warehouse *<select required value={destinationWarehouseId} onChange={e => setDestinationWarehouseId(e.target.value)}><option value="">Choose destination</option>{transferDestinations.map(w => <option key={w.id} value={w.id}>{w.branch.name} ({w.branch.code}) · {w.name} ({w.code})</option>)}</select></label>
          <label>Product *<select required value={transferProductId} onChange={e => setTransferProductId(e.target.value)}><option value="">Choose product</option>{products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
          <label>Quantity *<input required type="number" min="0.001" step={transferProduct ? 1 / (10 ** transferProduct.quantityScale) : "0.001"} value={transferQuantity} onChange={e => setTransferQuantity(e.target.value)} placeholder="Enter quantity" /></label>
          <label>Transfer reference<input maxLength={100} value={transferReference} onChange={e => setTransferReference(e.target.value)} placeholder="Optional transfer note / ref" /></label>
        </div>
        <label className={styles.note}>Notes<textarea rows={2} maxLength={500} value={transferNote} onChange={e => setTransferNote(e.target.value)} placeholder="Optional transfer notes" /></label>
        <div className={styles.actions}><span>Consumes source lots FEFO, carries expiry and cost lineage, and records paired dispatch/receipt movements atomically. Requires inventory.transfer.</span><button className={styles.primary} disabled={saving || !destinationWarehouseId || !transferProductId || !transferQuantity}>{saving ? "Transferring…" : "Transfer stock"}</button></div>
      </form>}
    </section>}
    {selected && <section className={styles.panel}>
      <div className={styles.heading}><div><p className={styles.eyebrow}>AVAILABLE WAREHOUSE STOCK</p><h2>Balances</h2></div><button className={styles.secondary} onClick={() => { setLoading(true); void load(); }} disabled={loading}>Refresh</button></div>
      {selected.balances.length === 0 ? <p className={styles.empty}>This warehouse has no available stock balances.</p> : <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>SKU</th><th>Unit</th><th>Available</th></tr></thead><tbody>{selected.balances.map(b => <tr key={b.product.id}><td>{b.product.name}</td><td>{b.product.sku}</td><td>{b.product.unitOfMeasure.replace(/_/g, " ")}</td><td><strong>{Number(b.quantity).toLocaleString(undefined, { maximumFractionDigits: 3 })}</strong></td></tr>)}</tbody></table></div>}
    </section>}
    {selected && <section className={styles.panel}>
      <div className={styles.heading}><div><p className={styles.eyebrow}>LOT TRACEABILITY & EXPIRY</p><h2>Active warehouse lots</h2><p className={styles.subtitle}>Remaining stock by batch, ordered by earliest expiry. Expiry alerts are informational; dispatch still enforces FEFO and blocks expired lots.</p></div></div>
      {selected.lots.length === 0 ? <p className={styles.empty}>No active warehouse lots with remaining stock.</p> : <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>Lot / source lot</th><th>Expiry</th><th>Received</th><th>Remaining</th><th>Unit cost</th><th>Purchase order</th></tr></thead><tbody>{selected.lots.map(lot => {
        const expiry = lot.expiryDate ? new Date(lot.expiryDate) : null;
        // Expiry values are calendar dates; compare in UTC so the alert does not shift with browser timezone.
        const today = new Date();
        const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
        const expiryUtc = expiry ? Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth(), expiry.getUTCDate()) : null;
        const daysLeft = expiryUtc === null ? null : Math.ceil((expiryUtc - todayUtc) / 86400000);
        const expiryLabel = daysLeft === null ? "No expiry set" : daysLeft < 0 ? "Expired" : daysLeft === 0 ? "Expires today" : daysLeft <= 30 ? `Due in ${daysLeft} days` : "In date";
        return <tr key={lot.id}><td>{lot.product.name}<small>{lot.product.sku}</small></td><td><strong>{lot.lotCode}</strong>{lot.sourceLotCode && <small>Source: {lot.sourceLotCode}</small>}</td><td>{expiry ? <><strong>{new Intl.DateTimeFormat(undefined, { timeZone: "UTC" }).format(expiry)}</strong><small>{expiryLabel}</small></> : expiryLabel}</td><td>{Number(lot.receivedQuantity).toLocaleString(undefined, { maximumFractionDigits: 3 })}</td><td><strong>{Number(lot.remainingQuantity).toLocaleString(undefined, { maximumFractionDigits: 3 })}</strong></td><td>{lot.unitCost === null ? "—" : Number(lot.unitCost).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>{lot.purchaseOrderId ? lot.purchaseOrderId : "—"}</td></tr>;
      })}</tbody></table></div>}
    </section>}
    {selected && <section className={styles.panel}>
      <div className={styles.heading}><div><p className={styles.eyebrow}>AUDITABLE WAREHOUSE HISTORY</p><h2>Recent movements</h2></div></div>
      {selected.movements.length === 0 ? <p className={styles.empty}>No warehouse movements recorded yet.</p> : <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Product</th><th>Movement</th><th>Quantity</th><th>Reference</th><th>Recorded by</th></tr></thead><tbody>{selected.movements.map(m => <tr key={m.id}><td>{new Date(m.createdAt).toLocaleString()}</td><td>{m.product.name}<small>{m.product.sku}</small></td><td>{m.type === "RECEIPT" ? "Received" : m.type === "DISPATCH" ? "Dispatched" : "Count variance"}</td><td>{m.quantity}</td><td>{m.reference || m.note || "—"}</td><td>{m.actorName}</td></tr>)}</tbody></table></div>}
    </section>}
    <p className={styles.footnote}>Warehouse balances are separate from branch sale stock. Dispatch is transactional: warehouse lots are consumed FEFO, branch inventory and lots are increased together, and an audit event is written. Expired warehouse lots cannot be dispatched.</p>
  </main>;
}
