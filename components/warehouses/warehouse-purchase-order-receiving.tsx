"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import styles from "./warehouse-purchase-order-receiving.module.css";

type WarehouseOption = { id: string; name: string; code: string; status: string };
type OrderLine = { id: string; orderedQuantity: string; receivedQuantity: string; unitCost: string; product: { id: string; name: string; sku: string; unitOfMeasure: string } };
type PurchaseOrder = { id: string; orderNumber: string; status: string; supplier: { id: string; name: string }; lines: OrderLine[] };
type ReceiptLine = { quantity: string; lotCode: string; expiryDate: string };

export function WarehousePurchaseOrderReceiving({ endpoint, warehouses }: { endpoint: string; warehouses: WarehouseOption[] }) {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [orderId, setOrderId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [values, setValues] = useState<Record<string, ReceiptLine>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const purchaseEndpoint = useMemo(() => endpoint.replace(/\/warehouses$/, "/purchase-orders"), [endpoint]);
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(purchaseEndpoint + "?page=1", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load purchase orders");
      const open = (data.orders || []).filter((order: PurchaseOrder) => ["ORDERED", "PARTIALLY_RECEIVED"].includes(order.status));
      setOrders(open);
      setOrderId(current => open.some((order: PurchaseOrder) => order.id === current) ? current : open[0]?.id || "");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load purchase orders"); }
    finally { setLoading(false); }
  }, [purchaseEndpoint]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  const selected = orders.find(order => order.id === orderId);
  const activeWarehouses = warehouses.filter(warehouse => warehouse.status === "ACTIVE");
  function updateLine(lineId: string, patch: Partial<ReceiptLine>) {
    setValues(current => ({ ...current, [lineId]: { quantity: current[lineId]?.quantity ?? "", lotCode: current[lineId]?.lotCode ?? "", expiryDate: current[lineId]?.expiryDate ?? "", ...patch } }));
  }
  async function receive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const lines = selected.lines.map(line => ({ lineId: line.id, ...(values[line.id] || { quantity: "", lotCode: "", expiryDate: "" }) })).filter(line => line.quantity.trim() !== "" && Number(line.quantity) > 0);
    if (!lines.length) { setError("Enter a received quantity for at least one order line."); return; }
    if (lines.some(line => !line.lotCode.trim())) { setError("Every received line needs its supplier lot or batch code."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(purchaseEndpoint + "/" + encodeURIComponent(selected.id) + "/receive-warehouse", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warehouseId, idempotencyKey: crypto.randomUUID(), lines }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Warehouse receipt failed");
      setNotice(`Purchase order ${data.orderNumber} received into warehouse. Status: ${data.status.toLowerCase().replace("_", " ")}.`);
      setValues({});
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Warehouse receipt failed"); }
    finally { setSaving(false); }
  }
  return <section className={styles.panel}>
    <div className={styles.heading}><div><p className={styles.eyebrow}>PURCHASING INTEGRATION</p><h2>Receive a purchase order into warehouse</h2><p>Record supplier lots against an open purchase order and update warehouse custody and order quantities together.</p></div><button type="button" className={styles.refresh} onClick={() => { setLoading(true); void load(); }} disabled={loading}>Refresh orders</button></div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {loading ? <p className={styles.empty}>Loading open purchase orders…</p> : orders.length === 0 ? <p className={styles.empty}>No open purchase orders are available for this branch.</p> : <form onSubmit={receive}>
      <div className={styles.fields}>
        <label>Purchase order<select required value={orderId} onChange={event => { setOrderId(event.target.value); setValues({}); }}><option value="">Choose purchase order</option>{orders.map(order => <option key={order.id} value={order.id}>{order.orderNumber} · {order.supplier.name} · {order.status.toLowerCase().replace("_", " ")}</option>)}</select></label>
        <label>Destination warehouse<select required value={warehouseId} onChange={event => setWarehouseId(event.target.value)}><option value="">Choose warehouse</option>{activeWarehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name} · {warehouse.code}</option>)}</select></label>
      </div>
      {selected && <div className={styles.lines}>
        {selected.lines.map(line => {
          const outstanding = Math.max(0, Number(line.orderedQuantity) - Number(line.receivedQuantity));
          const value = values[line.id] || { quantity: "", lotCode: "", expiryDate: "" };
          return <article className={styles.line} key={line.id}>
            <div className={styles.product}><strong>{line.product.name}</strong><span>{line.product.sku} · {line.product.unitOfMeasure.replace(/_/g, " ")}</span><small>Ordered {line.orderedQuantity} · Received {line.receivedQuantity} · Outstanding {outstanding}</small></div>
            <label>Received quantity<input type="number" min="0" max={outstanding} step="0.001" value={value.quantity} onChange={event => updateLine(line.id, { quantity: event.target.value })} placeholder="0 to skip" /></label>
            <label>Supplier lot / batch<input maxLength={60} value={value.lotCode} onChange={event => updateLine(line.id, { lotCode: event.target.value })} placeholder="Lot code" /></label>
            <label>Expiry date<input type="date" value={value.expiryDate} onChange={event => updateLine(line.id, { expiryDate: event.target.value })} /></label>
          </article>;
        })}
      </div>}
      <div className={styles.footer}><span>Receipt is atomic across purchase-order quantities, warehouse lots, balances, movement history and audit events. A failed receipt does not partially update stock.</span><button type="submit" disabled={saving || !selected || !warehouseId}>{saving ? "Receiving…" : "Receive into warehouse"}</button></div>
    </form>}
  </section>;
}
