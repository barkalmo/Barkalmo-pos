"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import styles from "./online-orders.module.css";

type OrderLine = { id: string; productName: string; sku: string; quantity: string; unitPrice: string; lineTotal: string };
type OrderRefund = { id: string; amount: string; providerReference: string; reason: string; createdAt: string };
type MpesaPayment = { id: string; status: "PENDING" | "SUCCESS" | "FAILED" | "DUPLICATE"; phoneNumber: string; amount: string; mpesaReceiptNumber: string | null; createdAt: string };
type PaystackPayment = { id: string; status: "PENDING" | "SUCCESS" | "FAILED" | "DUPLICATE"; amount: string; currencyCode: string; reference: string; createdAt: string };
type Order = {
  id: string; reference: string; customerName: string; customerPhone: string; customerEmail: string | null;
  fulfillmentType: "PICKUP" | "DELIVERY"; deliveryAddress: string | null; customerNote: string | null;
  status: "NEW" | "CONFIRMED" | "READY" | "FULFILLED" | "CANCELLED"; subtotal: string; total: string;
  paymentStatus: "PENDING" | "PAID_VERIFIED" | "PARTIALLY_REFUNDED" | "FAILED" | "REFUNDED"; paymentReference: string | null; paymentMethod: string | null;
  createdAt: string; lines: OrderLine[]; refunds: OrderRefund[]; mpesaPayments: MpesaPayment[]; paystackPayments: PaystackPayment[];
};
const money = (value: string) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const labels: Record<Order["status"], string> = { NEW: "New", CONFIRMED: "Confirmed", READY: "Ready", FULFILLED: "Fulfilled", CANCELLED: "Cancelled" };

export function OnlineOrders({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/online-orders`, [organizationSlug, branchId]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [filter, setFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [totalOrders, setTotalOrders] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [counts, setCounts] = useState({ NEW: 0, CONFIRMED: 0, READY: 0, FULFILLED: 0, CANCELLED: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mpesaSettingsOpen, setMpesaSettingsOpen] = useState(false);
  const [mpesaSettingsLoading, setMpesaSettingsLoading] = useState(false);
  const [mpesaSettingsSaving, setMpesaSettingsSaving] = useState(false);
  const [mpesaConfigExists, setMpesaConfigExists] = useState(false);
  const [mpesaForm, setMpesaForm] = useState({ businessShortCode: "", environment: "SANDBOX", transactionType: "CustomerPayBillOnline", consumerKey: "", consumerSecret: "", passkey: "" });
  const configBase = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/payments/mpesa/config`, [organizationSlug, branchId]);
  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: "1", status: filter });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`${base}?${params.toString()}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load online orders.");
      setOrders(result.orders || []);
      setTotalOrders(Number(result.total) || 0);
      setHasMore(Boolean(result.hasMore));
      if (result.counts) setCounts(result.counts);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load online orders."); }
    finally { setLoading(false); }
  }, [base, filter, search]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);

  async function requestMpesa(order: Order) {
    const phoneNumber = window.prompt("Enter the customer's Safaricom number (07…, 01… or 254…):");
    if (!phoneNumber?.trim()) return;
    setBusy(order.id); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/${encodeURIComponent(order.id)}/mpesa`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: phoneNumber.trim(), idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "M-Pesa request could not be started.");
      setNotice(result.message || `M-Pesa prompt sent for order ${order.reference}. Payment remains pending until Safaricom confirms it.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "M-Pesa request could not be started."); }
    finally { setBusy(""); }
  }

  async function requestPaystack(order: Order) {
    setBusy(order.id); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/${encodeURIComponent(order.id)}/paystack`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Paystack checkout could not be started.");
      if (typeof result.authorizationUrl !== "string" || !result.authorizationUrl.startsWith("https://checkout.paystack.com/")) {
        throw new Error("Paystack returned an invalid checkout address.");
      }
      window.location.assign(result.authorizationUrl);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Paystack checkout could not be started.");
      setBusy("");
    }
  }

  async function openMpesaSettings() {
    setMpesaSettingsOpen(value => !value);
    if (mpesaSettingsOpen) return;
    setMpesaSettingsLoading(true); setError("");
    try {
      const response = await fetch(configBase, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Only an organisation administrator can manage M-Pesa settings.");
      if (result.configuration) {
        setMpesaConfigExists(true);
        setMpesaForm(current => ({ ...current, businessShortCode: result.configuration.businessShortCode, environment: result.configuration.environment, transactionType: result.configuration.transactionType }));
      } else setMpesaConfigExists(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load M-Pesa settings."); }
    finally { setMpesaSettingsLoading(false); }
  }

  async function saveMpesaSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMpesaSettingsSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(configBase, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mpesaForm),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "M-Pesa settings could not be saved.");
      setMpesaConfigExists(true);
      setMpesaForm(current => ({ ...current, consumerKey: "", consumerSecret: "", passkey: "" }));
      setNotice("Daraja credentials encrypted and saved. A sandbox or production payment still needs to be tested by an authorised merchant administrator.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "M-Pesa settings could not be saved."); }
    finally { setMpesaSettingsSaving(false); }
  }

  useEffect(() => {
    if (!orders.some(order => order.mpesaPayments?.some(payment => payment.status === "PENDING") || order.paystackPayments?.some(payment => payment.status === "PENDING"))) return;
    const timer = window.setInterval(() => { void load(); }, 5000);
    return () => window.clearInterval(timer);
  }, [orders, load]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(orders.length / 50) + 1), status: filter });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`${base}?${params.toString()}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load more orders.");
      setOrders(current => {
        const ids = new Set(current.map(order => order.id));
        return [...current, ...(Array.isArray(result.orders) ? result.orders.filter((order: Order) => !ids.has(order.id)) : [])];
      });
      setTotalOrders(Number(result.total) || 0); setHasMore(Boolean(result.hasMore));
      if (result.counts) setCounts(result.counts);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load more orders."); }
    finally { setLoadingMore(false); }
  }, [base, orders.length, filter, search, loadingMore, hasMore]);

  async function update(order: Order, status: string) {
    setBusy(order.id); setError(""); setNotice("");
    try {
      const paymentReference = status === "PAYMENT_VERIFIED"
        ? window.prompt("Enter the transaction reference only after independently verifying payment.") : null;
      if (status === "PAYMENT_VERIFIED" && !paymentReference?.trim()) return;
      const paymentMethod = status === "PAYMENT_VERIFIED"
        ? window.prompt("Enter payment method: CASH, CARD, MOBILE_MONEY or BANK_TRANSFER.")?.trim().toUpperCase() : null;
      if (status === "PAYMENT_VERIFIED" && !["CASH","CARD","MOBILE_MONEY","BANK_TRANSFER"].includes(paymentMethod || "")) {
        setError("Enter a supported payment method."); return;
      }
      const nextStatus = status === "PAYMENT_VERIFIED" ? order.status : status;
      const payload = status === "PAYMENT_VERIFIED"
        ? { status: nextStatus, paymentStatus: "PAID_VERIFIED", paymentReference, paymentMethod }
        : { status: nextStatus };
      const response = await fetch(`${base}?orderId=${encodeURIComponent(order.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Order could not be updated.");
      setNotice(status === "PAYMENT_VERIFIED" ? `Payment recorded for order ${order.reference}.` : `Order ${order.reference} moved to ${labels[status as Order["status"]]}.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Order could not be updated."); }
    finally { setBusy(""); }
  }

  async function refund(order: Order) {
    const alreadyRefunded = order.refunds.reduce((sum, item) => sum + Number(item.amount), 0);
    const remaining = Math.max(0, Number(order.total) - alreadyRefunded);
    if (remaining <= 0) return;
    const amount = window.prompt(`Remaining refundable amount: KES ${money(String(remaining))}. Enter the amount already refunded by the payment provider:`, remaining.toFixed(2));
    if (!amount?.trim()) return;
    const providerReference = window.prompt("Enter the provider-issued refund transaction reference (only after the provider confirms the reversal):");
    if (!providerReference?.trim()) return;
    const reason = window.prompt("Reason for refund:");
    if (!reason?.trim()) return;
    setBusy(order.id); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/${encodeURIComponent(order.id)}/refunds`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amount.trim(), providerReference: providerReference.trim(), reason: reason.trim(), idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Refund could not be recorded.");
      setNotice(`Refund of KES ${money(String(result.refund.amount))} recorded for order ${order.reference}.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Refund could not be recorded."); }
    finally { setBusy(""); }
  }
  const visible = orders;
  function actions(order: Order) {
    if (order.status === "NEW") return <><button onClick={() => void update(order, "CONFIRMED")} disabled={busy === order.id}>Confirm order</button><button className={styles.cancel} onClick={() => void update(order, "CANCELLED")} disabled={busy === order.id}>Cancel</button></>;
    if (order.status === "CONFIRMED") return <><button onClick={() => void update(order, "READY")} disabled={busy === order.id}>Mark ready</button><button className={styles.cancel} onClick={() => void update(order, "CANCELLED")} disabled={busy === order.id}>Cancel</button></>;
    if (order.status === "READY") return <><button onClick={() => void update(order, "FULFILLED")} disabled={busy === order.id}>Mark fulfilled</button>{order.paymentStatus !== "PAID_VERIFIED" && <button className={styles.refresh} onClick={() => void update(order, "PAYMENT_VERIFIED")} disabled={busy === order.id}>Record verified payment</button>}</>;
    return null;
  }

  return <main className={styles.page}>
    <header className={styles.header}><div><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`} className={styles.back}>← Back to POS</Link><span className={styles.kicker}>CUSTOMER COMMERCE</span><h1>Online orders</h1><p>Review customer requests, confirm availability and manage fulfilment.</p></div><div className={styles.headerActions}><button className={styles.refresh} onClick={() => void load()}>↻ Refresh</button><button className={styles.refresh} onClick={() => void openMpesaSettings()}>M-Pesa setup</button></div></header>
    {error && <div className={styles.error} role="alert">{error}</div>}{notice && <div className={styles.success} role="status">{notice}</div>}
    {mpesaSettingsOpen && <section className={styles.mpesaSettings}>
      <div><span className={styles.kicker}>PAYMENT PROVIDER</span><h2>M-Pesa Daraja configuration</h2><p>{mpesaConfigExists ? "A merchant configuration is saved. Secrets are encrypted and never returned to this screen." : "Connect an authorised organisation-owned Daraja account. Use sandbox credentials for testing before enabling production."}</p></div>
      <form onSubmit={saveMpesaSettings}>
        <label>Business shortcode<input value={mpesaForm.businessShortCode} onChange={e => setMpesaForm(v => ({ ...v, businessShortCode: e.target.value }))} required maxLength={7} inputMode="numeric" /></label>
        <label>Environment<select value={mpesaForm.environment} onChange={e => setMpesaForm(v => ({ ...v, environment: e.target.value }))}><option value="SANDBOX">Sandbox</option><option value="PRODUCTION">Production</option></select></label>
        <label>Transaction type<select value={mpesaForm.transactionType} onChange={e => setMpesaForm(v => ({ ...v, transactionType: e.target.value }))}><option value="CustomerPayBillOnline">PayBill</option><option value="CustomerBuyGoodsOnline">Buy Goods / Till</option></select></label>
        <label>Consumer key<input type="password" autoComplete="new-password" value={mpesaForm.consumerKey} onChange={e => setMpesaForm(v => ({ ...v, consumerKey: e.target.value }))} required /></label>
        <label>Consumer secret<input type="password" autoComplete="new-password" value={mpesaForm.consumerSecret} onChange={e => setMpesaForm(v => ({ ...v, consumerSecret: e.target.value }))} required /></label>
        <label>STK passkey<input type="password" autoComplete="new-password" value={mpesaForm.passkey} onChange={e => setMpesaForm(v => ({ ...v, passkey: e.target.value }))} required /></label>
        <button type="submit" disabled={mpesaSettingsSaving || mpesaSettingsLoading}>{mpesaSettingsSaving ? "Saving encrypted credentials…" : "Save M-Pesa settings"}</button>
      </form>
      <p className={styles.disclaimer}>Only enter credentials belonging to this organisation&apos;s authorised merchant account. Do not share credentials in chat. Server-side encryption must be enabled by the deployment administrator before credentials can be saved.</p>
    </section>}
    <section className={styles.metrics}><article><span>New orders</span><strong>{counts.NEW}</strong></article><article><span>Confirmed</span><strong>{counts.CONFIRMED}</strong></article><article><span>Ready for collection</span><strong>{counts.READY}</strong></article><article><span>All orders</span><strong>{totalOrders}</strong></article></section>
    <section className={styles.listCard}><div className={styles.listHead}><div><span className={styles.kicker}>BRANCH INBOX</span><h2>Order queue</h2></div><div className={styles.queueTools}><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search customer, phone or order…" aria-label="Search online orders"/><select value={filter} onChange={e => setFilter(e.target.value)}><option value="ALL">All orders</option><option value="NEW">New</option><option value="CONFIRMED">Confirmed</option><option value="READY">Ready</option><option value="FULFILLED">Fulfilled</option><option value="CANCELLED">Cancelled</option></select></div></div>
      {loading ? <div className={styles.empty}>Loading orders…</div> : visible.length === 0 ? <div className={styles.empty}>No orders in this view yet. New customer requests will appear here.</div> :
      <div className={styles.orders}>{visible.map(order => <article className={styles.order} key={order.id}>
        <div className={styles.orderTop}><div><span className={styles.orderRef}>#{order.reference}</span><span className={styles.date}>{new Date(order.createdAt).toLocaleString()}</span></div><span className={styles[order.status.toLowerCase()]}>{labels[order.status]}</span></div>
        <div className={styles.orderGrid}><div><span className={styles.label}>CUSTOMER</span><strong>{order.customerName}</strong><a href={`tel:${order.customerPhone}`}>{order.customerPhone}</a>{order.customerEmail && <a href={`mailto:${order.customerEmail}`}>{order.customerEmail}</a>}</div><div><span className={styles.label}>FULFILMENT</span><strong>{order.fulfillmentType === "PICKUP" ? "Branch collection" : "Delivery requested"}</strong><p>{order.deliveryAddress || "Customer will collect from this branch."}</p></div><div><span className={styles.label}>ORDER TOTAL</span><strong className={styles.amount}>KES {money(order.total)}</strong><p>{order.lines.length} product line(s)</p></div></div>
        <div className={styles.lines}>{order.lines.map(line => <div key={line.id}><span>{line.productName} <small>({line.sku})</small> × {line.quantity}</span><b>KES {money(line.lineTotal)}</b></div>)}</div>
        {order.customerNote && <p className={styles.note}><b>Customer note:</b> {order.customerNote}</p>}
        <div className={styles.orderBottom}><span>Subtotal: KES {money(order.subtotal)} · Payment: {order.paymentStatus === "PAID_VERIFIED" ? `Verified (${order.paymentReference || "reference saved"})` : order.paymentStatus === "PARTIALLY_REFUNDED" ? "Partially refunded" : order.paymentStatus}</span><div>{actions(order)}{order.paymentStatus !== "PAID_VERIFIED" && order.paymentStatus !== "PARTIALLY_REFUNDED" && order.paymentStatus !== "REFUNDED" && order.status !== "CANCELLED" && <><button className={styles.refresh} onClick={() => void requestMpesa(order)} disabled={busy === order.id}>Send M-Pesa prompt</button>{order.customerEmail && <button className={styles.refresh} onClick={() => void requestPaystack(order)} disabled={busy === order.id}>Pay with Paystack</button>}</>}{(order.paymentStatus === "PAID_VERIFIED" || order.paymentStatus === "PARTIALLY_REFUNDED") && <button className={styles.refresh} onClick={() => void refund(order)} disabled={busy === order.id}>Record refund</button>}</div></div>
        {order.mpesaPayments?.length > 0 && <div className={styles.lines}><b>M-Pesa attempts</b>{order.mpesaPayments.map(payment => <div key={payment.id}><span>{payment.status} · {payment.phoneNumber} · KES {money(payment.amount)}</span><b>{payment.mpesaReceiptNumber || new Date(payment.createdAt).toLocaleString()}</b></div>)}</div>}
        {order.paystackPayments?.length > 0 && <div className={styles.lines}><b>Paystack attempts</b>{order.paystackPayments.map(payment => <div key={payment.id}><span>{payment.status} · {payment.currencyCode} {money(payment.amount)}</span><b>{payment.reference}</b></div>)}</div>}
        {order.refunds.length > 0 && <div className={styles.lines}><b>Refund history</b>{order.refunds.map(item => <div key={item.id}><span>KES {money(item.amount)} · {item.reason} <small>({item.providerReference})</small></span><b>{new Date(item.createdAt).toLocaleString()}</b></div>)}</div>}
      </article>)}</div>}
      {hasMore && <div className={styles.loadMore}><span>{orders.length} loaded · {totalOrders} total</span><button type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load more orders"}</button></div>}
    </section>
    <p className={styles.disclaimer}>Confirming an order reserves tracked stock. Cancellation releases it; fulfilment deducts it from inventory. Payment is not collected here. Only record a refund after the payment provider has completed the reversal and issued its reference; this screen records the refund for reconciliation and does not move money or restore stock.</p>
  </main>;
}
