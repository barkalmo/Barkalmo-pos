"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./sales-workspace.module.css";

type ReturnHistory = { id: string; reference: string; reason: string; refundMethod: string; refundReference: string | null; total: string; createdAt: string; lines: { saleLineId: string; productName: string; sku: string; quantity: string; refundAmount: string }[] };
type Sale = {
  id: string; receiptNo: string; status: string; subtotal: string; taxTotal: string;
  grandTotal: string; loyaltyDiscount: string; loyaltyPointsRedeemed: number;
  promotionDiscount: string; createdAt: string;
  customer: { customerCode: string; displayName: string } | null;
  lines: { id: string; quantity: string; unitPrice: string; lineTotal: string; product: { name: string; sku: string }; lotAllocations: { quantity: string; lotCode: string; expiryDate: string | null }[] }[];
  payments: { method: string; amount: string; reference: string | null }[];
};

const money = (value: string | number) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateLabel = (value: string) => new Date(value).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" });

export function SalesWorkspace({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/sales`, [organizationSlug, branchId]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalRecords, setTotalRecords] = useState(0);
  const [summary, setSummary] = useState({ amount: "0", items: "0" });
  const [error, setError] = useState("");
  const [returnHistory, setReturnHistory] = useState<ReturnHistory[]>([]);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState("");
  const [refundMethod, setRefundMethod] = useState("CASH");
  const [refundReference, setRefundReference] = useState("");
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState("");
  const [returnSuccess, setReturnSuccess] = useState("");

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: "1" });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (query.trim()) params.set("q", query.trim());
      if (status !== "ALL") params.set("status", status);
      const response = await fetch(`${endpoint}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load sales for this branch.");
      setSales(Array.isArray(data.sales) ? data.sales : []);
      setHasMore(Boolean(data.hasMore));
      setTotalRecords(Number(data.total) || 0);
      setSummary({ amount: String(data.summary?.amount ?? "0"), items: String(data.summary?.items ?? "0") });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load sales.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [endpoint, from, to, query, status]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(sales.length / 50) + 1) });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (query.trim()) params.set("q", query.trim());
      if (status !== "ALL") params.set("status", status);
      const response = await fetch(`${endpoint}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more sales.");
      setSales((current) => {
        const existing = new Set(current.map((sale) => sale.id));
        return [...current, ...(Array.isArray(data.sales) ? data.sales.filter((sale: Sale) => !existing.has(sale.id)) : [])];
      });
      setHasMore(Boolean(data.hasMore));
      setTotalRecords(Number(data.total) || 0);
      setSummary({ amount: String(data.summary?.amount ?? "0"), items: String(data.summary?.items ?? "0") });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load more sales.");
    } finally {
      setLoadingMore(false);
    }
  }, [endpoint, from, to, query, status, sales.length, loadingMore, hasMore]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);

  const filtered = sales;
  const totals = {
    amount: Number(summary.amount),
    count: totalRecords,
    items: Number(summary.items),
  };
  const activeSale = filtered.find((sale) => sale.id === selected) ?? sales.find((sale) => sale.id === selected) ?? null;

  useEffect(() => {
    if (!activeSale) return;
    let cancelled = false;
    const loadReturns = async () => {
      try {
        const response = await fetch(`${endpoint}/${encodeURIComponent(activeSale.id)}/returns`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load return history.");
        if (!cancelled) setReturnHistory(Array.isArray(data.returns) ? data.returns : []);
      } catch {
        if (!cancelled) setReturnHistory([]);
      }
    };
    void loadReturns();
    return () => { cancelled = true; };
  }, [activeSale?.id, endpoint]);

  const returnedByLine = new Map<string, number>();
  for (const record of returnHistory) for (const line of record.lines) {
    returnedByLine.set(line.saleLineId, (returnedByLine.get(line.saleLineId) || 0) + Number(line.quantity));
  }

  async function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeSale || returning) return;
    const lines = activeSale.lines.map(line => ({ saleLineId: line.id, quantity: returnQuantities[line.id] || "" }))
      .filter(line => line.quantity.trim() !== "" && Number(line.quantity) > 0);
    if (!lines.length) { setReturnError("Enter a return quantity for at least one item."); return; }
    setReturning(true); setReturnError(""); setReturnSuccess("");
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(activeSale.id)}/returns`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines, reason: returnReason, refundMethod, refundReference, idempotencyKey: crypto.randomUUID() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to process this return.");
      setReturnSuccess(`Return ${data.saleReturn.reference} recorded · KES ${money(data.saleReturn.total)} refunded.`);
      setReturnQuantities({});
      await load(true);
      const historyResponse = await fetch(`${endpoint}/${encodeURIComponent(activeSale.id)}/returns`, { cache: "no-store" });
      const historyData = await historyResponse.json();
      if (historyResponse.ok) setReturnHistory(Array.isArray(historyData.returns) ? historyData.returns : []);
    } catch (caught) {
      setReturnError(caught instanceof Error ? caught.message : "Unable to process this return.");
    } finally { setReturning(false); }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <div className={styles.breadcrumbs}><Link href="/">Workspace</Link><span>/</span><span>Operations</span><span>/</span><strong>Sales</strong></div>
          <p className={styles.eyebrow}>BRANCH OPERATIONS</p>
          <h1>Sales</h1>
          <p className={styles.subtitle}>Review completed transactions, receipts, customers and payment records for this branch.</p>
        </div>
        <div className={styles.actions}>
          <Link className={styles.primary} href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`}>Open checkout <span>↗</span></Link>
          <button className={styles.secondary} onClick={() => void load(true)} disabled={refreshing}>{refreshing ? "Refreshing…" : "↻ Refresh"}</button>
        </div>
      </header>

      {error && <div className={styles.error} role="alert"><strong>Sales could not be loaded.</strong><span>{error}</span><button onClick={() => void load()}>Try again</button></div>}

      <section className={styles.metrics} aria-label="Filtered sales summary">
        <article><span>TRANSACTIONS</span><strong>{loading ? "—" : totals.count.toLocaleString("en-KE")}</strong><small>Matching records</small></article>
        <article><span>NET SALES</span><strong>{loading ? "—" : `KES ${money(totals.amount)}`}</strong><small>After recorded returns and refunds</small></article>
        <article><span>ITEM QUANTITY</span><strong>{loading ? "—" : totals.items.toLocaleString("en-KE")}</strong><small>Across matching receipts</small></article>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHeading}><div><p className={styles.eyebrow}>TRANSACTION REGISTER</p><h2>Receipt history</h2></div><span className={styles.recordCount}>{filtered.length} matching · {sales.length} loaded of {totalRecords} records</span></div>
        <div className={styles.filters}>
          <label className={styles.search}> <span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search receipt, customer, SKU or item…" aria-label="Search sales" /></label>
          <label className={styles.filter}>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">All statuses</option><option value="COMPLETED">Completed</option><option value="VOIDED">Voided</option><option value="REFUNDED">Refunded</option></select></label>
          <label className={styles.filter}>From<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
          <label className={styles.filter}>To<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
          {(query || status !== "ALL" || from || to) && <button className={styles.clear} onClick={() => { setQuery(""); setStatus("ALL"); setFrom(""); setTo(""); }}>Clear filters</button>}
        </div>

        {loading ? <div className={styles.empty}>Loading branch sales…</div> : filtered.length === 0 ? (
          <div className={styles.empty}><span>◷</span><strong>{sales.length ? "No matching receipts" : "No sales recorded yet"}</strong><p>{sales.length ? "Try changing your search or date filters." : "Completed checkout transactions will appear here automatically."}</p>{!sales.length && <Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`}>Go to checkout ↗</Link>}</div>
        ) : (
          <div className={styles.tableWrap}><table><thead><tr><th>RECEIPT</th><th>DATE & TIME</th><th>CUSTOMER</th><th>ITEMS</th><th>PAYMENT</th><th className={styles.amount}>TOTAL (KES)</th><th>STATUS</th><th><span className={styles.srOnly}>Details</span></th></tr></thead><tbody>
            {filtered.map((sale) => <tr key={sale.id}>
              <td><button className={styles.receiptLink} onClick={() => setSelected(sale.id)}>{sale.receiptNo}</button></td>
              <td>{dateLabel(sale.createdAt)}</td><td>{sale.customer?.displayName ?? <span className={styles.muted}>Walk-in</span>}{sale.customer && <small className={styles.subCell}>{sale.customer.customerCode}</small>}</td>
              <td>{sale.lines.reduce((sum, line) => sum + Number(line.quantity), 0).toLocaleString("en-KE")}</td>
              <td>{sale.payments.map((payment) => payment.method.replace(/_/g, " ")).join(", ") || "—"}</td>
              <td className={styles.amount}><strong>{money(sale.grandTotal)}</strong></td>
              <td><span className={sale.status === "COMPLETED" ? styles.status : styles.statusOther}>{sale.status}</span></td>
              <td><button className={styles.view} onClick={() => setSelected(sale.id)} aria-label={`View receipt ${sale.receiptNo}`}>View ↗</button></td>
            </tr>)}
          </tbody></table></div>
        )}
        {hasMore && <div className={styles.pagination}><button className={styles.secondary} onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : `Load more sales · ${Math.max(0, totalRecords - sales.length)} remaining`}</button></div>}
      </section>

      {activeSale && <div className={styles.overlay} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
        <section className={styles.detail} role="dialog" aria-modal="true" aria-labelledby="sale-detail-title">
          <div className={styles.detailHead}><div><p className={styles.eyebrow}>TRANSACTION DETAIL</p><h2 id="sale-detail-title">Receipt</h2><span>{activeSale.receiptNo}</span></div><div className={styles.detailActions}><button className={styles.printReceipt} onClick={() => window.print()}>Print receipt ↗</button><button className={styles.close} onClick={() => setSelected(null)} aria-label="Close receipt details">×</button></div></div>
          <div className={styles.detailMeta}><div><span>DATE</span><strong>{dateLabel(activeSale.createdAt)}</strong></div><div><span>CUSTOMER</span><strong>{activeSale.customer?.displayName ?? "Walk-in customer"}</strong></div><div><span>STATUS</span><strong>{activeSale.status}</strong></div></div>
          <h3>Items sold</h3><div className={styles.detailLines}>{activeSale.lines.map((line, index) => <div key={`${line.product.sku}-${index}`}><span><strong>{line.product.name}</strong><small>{line.product.sku} · {line.quantity} × KES {money(line.unitPrice)}</small>{line.lotAllocations.length > 0 && <small>Lots: {line.lotAllocations.map(allocation => allocation.lotCode + " (" + allocation.quantity + ")" + (allocation.expiryDate ? " · exp " + new Date(allocation.expiryDate).toLocaleDateString() : "")).join(", ")}</small>}</span><strong>KES {money(line.lineTotal)}</strong></div>)}</div>
          <div className={styles.breakdown}><div><span>Subtotal</span><strong>KES {money(activeSale.subtotal)}</strong></div><div><span>Tax</span><strong>KES {money(activeSale.taxTotal)}</strong></div>{Number(activeSale.promotionDiscount) > 0 && <div><span>Promotion discount</span><strong>− KES {money(activeSale.promotionDiscount)}</strong></div>}{Number(activeSale.loyaltyDiscount) > 0 && <div><span>Loyalty discount ({activeSale.loyaltyPointsRedeemed} points)</span><strong>− KES {money(activeSale.loyaltyDiscount)}</strong></div>}<div className={styles.total}><span>Total</span><strong>KES {money(activeSale.grandTotal)}</strong></div></div>
          <h3>Payments</h3><div className={styles.paymentLines}>{activeSale.payments.map((payment, index) => <div key={index}><span><strong>{payment.method.replace(/_/g, " ")}</strong><small>{payment.reference || "No payment reference recorded"}</small></span><strong>KES {money(payment.amount)}</strong></div>)}</div>
          <section className={styles.returnPanel}>
            <div className={styles.returnHeading}><div><p className={styles.eyebrow}>RETURNS & REFUNDS</p><h3>Process item return</h3></div><span>{activeSale.status}</span></div>
            {(activeSale.status === "COMPLETED" || activeSale.status === "PARTIALLY_REFUNDED") ? (
              <form className={styles.returnForm} onSubmit={submitReturn}>
                {activeSale.lines.map(line => {
                  const remaining = Math.max(0, Number(line.quantity) - (returnedByLine.get(line.id) || 0));
                  return <label key={line.id}><span><strong>{line.product.name}</strong><small>{remaining.toLocaleString("en-KE")} remaining · {line.product.sku}</small></span><input aria-label={`Return quantity for ${line.product.name}`} inputMode="decimal" value={returnQuantities[line.id] || ""} onChange={event => setReturnQuantities(current => ({ ...current, [line.id]: event.target.value }))} placeholder="0" disabled={remaining <= 0} /></label>;
                })}
                <label className={styles.returnWide}>Reason<input value={returnReason} onChange={event => setReturnReason(event.target.value)} required minLength={3} maxLength={500} placeholder="Reason for the return" /></label>
                <label>Refund method<select value={refundMethod} onChange={event => setRefundMethod(event.target.value)}><option value="CASH">Cash</option><option value="CARD">Card</option><option value="MOBILE_MONEY">Mobile money</option><option value="BANK_TRANSFER">Bank transfer</option></select></label>
                <label>Refund reference<input value={refundReference} onChange={event => setRefundReference(event.target.value)} maxLength={120} required={refundMethod !== "CASH"} placeholder="Optional transaction reference" /></label>
                {returnError && <p className={styles.returnError} role="alert">{returnError}</p>}
                {returnSuccess && <p className={styles.returnSuccess} role="status">{returnSuccess}</p>}
                <button className={styles.returnSubmit} type="submit" disabled={returning}>{returning ? "Processing return…" : "Record return & refund"}</button>
                <p className={styles.returnHint}>This records the refund in Barkalmo and restores tracked stock to its original lots. External payment reversal must be completed through the selected payment provider.</p>
              </form>
            ) : <p className={styles.returnHint}>This receipt is not eligible for another return.</p>}
            <div className={styles.returnHistory}><strong>Return history</strong>{returnHistory.length ? returnHistory.map(record => <article key={record.id}><div><b>{record.reference}</b><small>{new Date(record.createdAt).toLocaleString("en-KE")} · {record.refundMethod.replace(/_/g," ")}</small><small>{record.reason}</small></div><strong>KES {money(record.total)}</strong></article>) : <p>No returns recorded for this receipt.</p>}</div>
          </section>
        </section>
      </div>}
    </main>
  );
}
