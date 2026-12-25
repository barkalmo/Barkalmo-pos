"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./purchasing.module.css";

type Supplier = { id: string; name: string; contactName: string | null; email: string | null; phone: string | null; taxNumber: string | null; address: string | null; notes: string | null };
type Product = { id: string; name: string; sku: string; unitOfMeasure: string; quantityScale: number; trackInventory: boolean };
type Line = { id: string; orderedQuantity: string; receivedQuantity: string; unitCost: string; product: Product };
type Order = { id: string; orderNumber: string; status: string; notes: string | null; orderedAt: string | null; expectedAt: string | null; receivedAt: string | null; supplier: { id: string; name: string }; lines: Line[] };
type DraftLine = { productId: string; quantity: string; unitCost: string };
const currency = (n: number) => n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Purchasing({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderSearch, setOrderSearch] = useState("");
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [purchaseSummary, setPurchaseSummary] = useState({ total: 0, open: 0, overdue: 0 });
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showSupplier, setShowSupplier] = useState(false);
  const [showOrder, setShowOrder] = useState(false);
  const [supplier, setSupplier] = useState({ name: "", contactName: "", email: "", phone: "", taxNumber: "", address: "", notes: "" });
  const [supplierId, setSupplierId] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [expectedAt, setExpectedAt] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [draftLines, setDraftLines] = useState<DraftLine[]>([{ productId: "", quantity: "1", unitCost: "" }]);
  const [receiving, setReceiving] = useState<Order | null>(null);
  const [receivedValues, setReceivedValues] = useState<Record<string, string>>({});
  const [lotCodes, setLotCodes] = useState<Record<string, string>>({});
  const [expiryDates, setExpiryDates] = useState<Record<string, string>>({});
  const [manufactureDates, setManufactureDates] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError("");
    try {
      const orderParams = new URLSearchParams({ page: "1" });
      if (orderSearch.trim()) orderParams.set("q", orderSearch.trim());
      const [supplierRes, orderRes] = await Promise.all([fetch(`${base}/suppliers`, { cache: "no-store" }), fetch(`${base}/purchase-orders?${orderParams.toString()}`, { cache: "no-store" })]);
      const [supplierData, orderData] = await Promise.all([supplierRes.json(), orderRes.json()]);
      if (!supplierRes.ok) throw new Error(supplierData.error || "Unable to load suppliers");
      if (!orderRes.ok) throw new Error(orderData.error || "Unable to load purchase orders");
      setSuppliers(supplierData.suppliers || []); setOrders(orderData.orders || []); setProducts(orderData.products || []);
      setOrdersTotal(Number(orderData.total) || 0); setOrdersHasMore(Boolean(orderData.hasMore));
      setPurchaseSummary({
        total: Number(orderData.summary?.total) || 0,
        open: Number(orderData.summary?.open) || 0,
        overdue: Number(orderData.summary?.overdue) || 0,
      });
      setSupplierId(current => current && supplierData.suppliers?.some((s: Supplier) => s.id === current) ? current : supplierData.suppliers?.[0]?.id || "");
      setDraftLines(current => current.map(line => ({ ...line, productId: line.productId || orderData.products?.find((p: Product) => p.trackInventory)?.id || "" })));
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load purchasing"); }
    finally { setLoading(false); }
  }, [base, orderSearch]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);

  const loadMoreOrders = useCallback(async () => {
    if (loadingMoreOrders || !ordersHasMore) return;
    setLoadingMoreOrders(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(orders.length / 50) + 1) });
      if (orderSearch.trim()) params.set("q", orderSearch.trim());
      const response = await fetch(`${base}/purchase-orders?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more purchase orders");
      setOrders(current => {
        const ids = new Set(current.map(order => order.id));
        return [...current, ...(Array.isArray(data.orders) ? data.orders.filter((order: Order) => !ids.has(order.id)) : [])];
      });
      setOrdersTotal(Number(data.total) || 0); setOrdersHasMore(Boolean(data.hasMore));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load more purchase orders"); }
    finally { setLoadingMoreOrders(false); }
  }, [base, orders.length, orderSearch, loadingMoreOrders, ordersHasMore]);

  async function createSupplier(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(`${base}/suppliers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(supplier) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Supplier could not be saved");
      setSupplier({ name: "", contactName: "", email: "", phone: "", taxNumber: "", address: "", notes: "" }); setShowSupplier(false); setNotice("Supplier saved."); await load(); setSupplierId(data.supplier.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Supplier could not be saved"); }
    finally { setSaving(false); }
  }

  async function createOrder(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const lines = draftLines.filter(l => l.productId && l.quantity && l.unitCost);
      if (!lines.length) throw new Error("Add at least one product with quantity and unit cost.");
      const res = await fetch(`${base}/purchase-orders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplierId, orderNumber, expectedAt: expectedAt || undefined, notes: orderNotes, lines }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Purchase order could not be created");
      setShowOrder(false); setOrderNumber(""); setExpectedAt(""); setOrderNotes(""); setDraftLines([{ productId: products.find(p => p.trackInventory)?.id || "", quantity: "1", unitCost: "" }]); setNotice(`Purchase order ${data.order.orderNumber} created.`); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Purchase order could not be created"); }
    finally { setSaving(false); }
  }

  async function receiveOrder(e: FormEvent) {
    e.preventDefault(); if (!receiving) return; setSaving(true); setError(""); setNotice("");
    try {
      const lines = receiving.lines.map(line => ({
        lineId: line.id, quantity: receivedValues[line.id] || "0",
        lotCode: lotCodes[line.id] || "", expiryDate: expiryDates[line.id] || undefined,
        manufactureDate: manufactureDates[line.id] || undefined,
      })).filter(line => Number(line.quantity) > 0);
      if (!lines.length) throw new Error("Enter at least one received quantity.");
      if (lines.some(line => !line.lotCode.trim())) throw new Error("Enter a lot / batch code for every received line.");
      const res = await fetch(`${base}/purchase-orders/${encodeURIComponent(receiving.id)}/receive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), lines }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Goods could not be received");
      setReceiving(null); setReceivedValues({}); setLotCodes({}); setExpiryDates({}); setManufactureDates({}); setNotice(`Goods received. Order status: ${data.status.replace(/_/g, " ").toLowerCase()}.`); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Goods could not be received"); }
    finally { setSaving(false); }
  }

  const openOrders = orders.filter(o => ["ORDERED", "PARTIALLY_RECEIVED"].includes(o.status));
  const supplierInput = (key: keyof typeof supplier, label: string, type = "text") => <label>{label}<input type={type} value={supplier[key]} onChange={e => setSupplier(s => ({ ...s, [key]: e.target.value }))} /></label>;

  return <main className={styles.page}>
    <header className={styles.header}><div><Link href="/" className={styles.back}>← Workspace overview</Link><p className={styles.eyebrow}>SUPPLY CHAIN</p><h1>Purchasing & suppliers</h1><p className={styles.subtitle}>Manage suppliers, place branch purchase orders and receive goods directly into stock.</p></div><div className={styles.actions}><button className={styles.secondary} type="button" onClick={() => setShowSupplier(v => !v)}>+ Supplier</button><button className={styles.primary} type="button" disabled={!suppliers.length || !products.some(p => p.trackInventory)} onClick={() => setShowOrder(v => !v)}>+ Purchase order</button></div></header>
    {error && <div className={styles.error} role="alert">{error}</div>}{notice && <div className={styles.success} role="status">{notice}</div>}
    <section className={styles.metrics}><article><span>Active suppliers</span><strong>{loading ? "—" : suppliers.length}</strong></article><article><span>Open purchase orders</span><strong>{loading ? "—" : purchaseSummary.open}</strong></article><article><span>Overdue receipts</span><strong>{loading ? "—" : purchaseSummary.overdue}</strong></article><article><span>Purchase orders</span><strong>{loading ? "—" : purchaseSummary.total}</strong></article></section>
    {showSupplier && <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>SUPPLIER DIRECTORY</span><h2>Add supplier</h2></div></div><form className={styles.form} onSubmit={createSupplier}><div className={styles.fields}>{supplierInput("name","Supplier / business name *")}{supplierInput("contactName","Contact person")}{supplierInput("email","Email","email")}{supplierInput("phone","Phone")}{supplierInput("taxNumber","Tax PIN / registration number")}{supplierInput("address","Address")}</div><label>Notes<textarea value={supplier.notes} onChange={e => setSupplier(s => ({ ...s, notes: e.target.value }))} rows={2} /></label><div className={styles.formActions}><button type="button" className={styles.secondary} onClick={() => setShowSupplier(false)}>Cancel</button><button className={styles.primary} disabled={saving || !supplier.name.trim()}>{saving ? "Saving…" : "Save supplier"}</button></div></form></section>}
    {showOrder && <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>PURCHASE COMMITMENT</span><h2>Create purchase order</h2></div></div><form className={styles.form} onSubmit={createOrder}><div className={styles.fields}><label>Supplier *<select required value={supplierId} onChange={e => setSupplierId(e.target.value)}>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Order number *<input required value={orderNumber} onChange={e => setOrderNumber(e.target.value)} placeholder="PO-2026-001" /></label><label>Expected delivery<input type="date" value={expectedAt} onChange={e => setExpectedAt(e.target.value)} /></label><label>Internal notes<input value={orderNotes} onChange={e => setOrderNotes(e.target.value)} maxLength={1000} /></label></div><div className={styles.lineHeading}><h3>Order lines</h3><button type="button" className={styles.textButton} onClick={() => setDraftLines(lines => [...lines,{productId:products.find(p=>p.trackInventory)?.id||"",quantity:"1",unitCost:""}])}>+ Add line</button></div>{draftLines.map((line,i)=><div className={styles.orderLine} key={i}><label>Product<select value={line.productId} onChange={e=>setDraftLines(lines=>lines.map((l,j)=>i===j?{...l,productId:e.target.value}:l))}>{products.filter(p=>p.trackInventory).map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label><label>Quantity<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={e=>setDraftLines(lines=>lines.map((l,j)=>i===j?{...l,quantity:e.target.value}:l))}/></label><label>Unit cost (KES)<input type="number" min="0.01" step="0.01" value={line.unitCost} onChange={e=>setDraftLines(lines=>lines.map((l,j)=>i===j?{...l,unitCost:e.target.value}:l))}/></label><button type="button" className={styles.remove} disabled={draftLines.length===1} onClick={()=>setDraftLines(lines=>lines.filter((_,j)=>j!==i))}>×</button></div>)}<div className={styles.formActions}><button type="button" className={styles.secondary} onClick={()=>setShowOrder(false)}>Cancel</button><button className={styles.primary} disabled={saving||!supplierId}>{saving?"Creating…":"Create & place order"}</button></div></form></section>}
    {receiving && <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>GOODS RECEIPT</span><h2>Receive {receiving.orderNumber}</h2><p>{receiving.supplier.name}</p></div><button type="button" className={styles.secondary} onClick={()=>setReceiving(null)}>Close</button></div><form className={styles.form} onSubmit={receiveOrder}><div className={styles.receiveLines}>{receiving.lines.map(line=>{const outstanding=Number(line.orderedQuantity)-Number(line.receivedQuantity);return <div className={styles.receiveLine} key={line.id}><div><strong>{line.product.name}</strong><small>{line.product.sku} · Ordered {line.orderedQuantity} · Received {line.receivedQuantity} · Outstanding {outstanding}</small></div><div className={styles.fields}><label>Receive now<input type="number" min="0" max={outstanding} step={1/(10**line.product.quantityScale)} value={receivedValues[line.id]||""} onChange={e=>setReceivedValues(v=>({...v,[line.id]:e.target.value}))} placeholder="0"/></label><label>Lot / batch code<input required={Number(receivedValues[line.id]||0)>0} maxLength={60} value={lotCodes[line.id]||""} onChange={e=>setLotCodes(v=>({...v,[line.id]:e.target.value}))} placeholder="Supplier batch code"/></label><label>Manufacture date<input type="date" value={manufactureDates[line.id]||""} onChange={e=>setManufactureDates(v=>({...v,[line.id]:e.target.value}))}/></label><label>Expiry date<input type="date" value={expiryDates[line.id]||""} onChange={e=>setExpiryDates(v=>({...v,[line.id]:e.target.value}))}/></label></div></div>})}</div><div className={styles.formActions}><button type="button" className={styles.secondary} onClick={()=>setReceiving(null)}>Cancel</button><button className={styles.primary} disabled={saving}>{saving?"Posting receipt…":"Post goods receipt"}</button></div></form></section>}
    <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>SUPPLIER DIRECTORY</span><h2>Suppliers</h2></div></div>{loading?<div className={styles.empty}>Loading suppliers…</div>:suppliers.length===0?<div className={styles.empty}>No suppliers yet. Add your first supplier to begin purchasing.</div>:<div className={styles.supplierGrid}>{suppliers.map(s=><article className={styles.supplier} key={s.id}><strong>{s.name}</strong><span>{s.contactName||"No contact person"}</span><span>{s.phone||s.email||"No contact details"}</span>{s.taxNumber&&<small>PIN: {s.taxNumber}</small>}</article>)}</div>}</section>
    <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>PROCUREMENT REGISTER</span><h2>Purchase orders</h2></div><button type="button" className={styles.secondary} onClick={()=>{setLoading(true);void load()}} disabled={loading}>↻ Refresh</button></div><div className={styles.orderTools}><span>{orders.length} loaded · {ordersTotal} total</span><input value={orderSearch} onChange={e=>setOrderSearch(e.target.value)} placeholder="Search order number or supplier…" aria-label="Search purchase orders"/></div>{loading?<div className={styles.empty}>Loading purchase orders…</div>:orders.length===0?<div className={styles.empty}>No matching purchase orders found.</div>:<div className={styles.tableWrap}><table><thead><tr><th>Order</th><th>Supplier</th><th>Lines</th><th>Status</th><th>Expected</th><th>Action</th></tr></thead><tbody>{orders.map(o=><tr key={o.id}><td><strong>{o.orderNumber}</strong><small>{o.orderedAt?new Date(o.orderedAt).toLocaleDateString():"—"}</small></td><td>{o.supplier.name}</td><td>{o.lines.length}</td><td><span className={styles.status}>{o.status.replace(/_/g," ")}</span></td><td>{o.expectedAt?new Date(o.expectedAt).toLocaleDateString():"—"}</td><td>{["ORDERED","PARTIALLY_RECEIVED"].includes(o.status)?<button className={styles.textButton} type="button" onClick={()=>{setReceiving(o);setReceivedValues({});setLotCodes({});setExpiryDates({});setManufactureDates({})}}>Receive goods</button>:"—"}</td></tr>)}</tbody></table></div>}{ordersHasMore&&<div className={styles.orderMore}><button type="button" onClick={()=>void loadMoreOrders()} disabled={loadingMoreOrders}>{loadingMoreOrders?"Loading…":`Load more purchase orders · ${Math.max(0,ordersTotal-orders.length)} remaining`}</button></div>}</section>
    <p className={styles.footnote}>Receipts update purchase-order quantities, branch stock balances and inventory movement history in one database transaction. Partial receipts are supported; over-receiving and cross-organization references are rejected.</p>
  </main>;
}
