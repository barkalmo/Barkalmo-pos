"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./sales-workspace.module.css";

type Sale = {
  id: string; receiptNo: string; status: string; subtotal: string; taxTotal: string;
  grandTotal: string; loyaltyDiscount: string; loyaltyPointsRedeemed: number;
  promotionDiscount: string; createdAt: string;
  customer: { customerCode: string; displayName: string } | null;
  lines: { quantity: string; unitPrice: string; lineTotal: string; product: { name: string; sku: string }; lotAllocations: { quantity: string; lotCode: string; expiryDate: string | null }[] }[];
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
  const [error, setError] = useState("");

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: "1" });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`${endpoint}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load sales for this branch.");
      setSales(Array.isArray(data.sales) ? data.sales : []);
      setHasMore(Boolean(data.hasMore));
      setTotalRecords(Number(data.total) || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load sales.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [endpoint, from, to]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(sales.length / 50) + 1) });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`${endpoint}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more sales.");
      setSales((current) => {
        const existing = new Set(current.map((sale) => sale.id));
        return [...current, ...(Array.isArray(data.sales) ? data.sales.filter((sale: Sale) => !existing.has(sale.id)) : [])];
      });
      setHasMore(Boolean(data.hasMore));
      setTotalRecords(Number(data.total) || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load more sales.");
    } finally {
      setLoadingMore(false);
    }
  }, [endpoint, from, to, sales.length, loadingMore, hasMore]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return sales.filter((sale) => {
      const matchesQuery = !needle || [
        sale.receiptNo, sale.customer?.displayName ?? "", sale.customer?.customerCode ?? "",
        ...sale.lines.flatMap((line) => [line.product.name, line.product.sku]),
        ...sale.payments.map((payment) => payment.reference ?? ""),
      ].some((value) => value.toLowerCase().includes(needle));
      const day = sale.createdAt.slice(0, 10);
      return matchesQuery && (status === "ALL" || sale.status === status) && (!from || day >= from) && (!to || day <= to);
    });
  }, [sales, query, status, from, to]);

  const totals = useMemo(() => ({
    amount: filtered.reduce((sum, sale) => sum + Number(sale.grandTotal), 0),
    count: filtered.length,
    items: filtered.reduce((sum, sale) => sum + sale.lines.reduce((lineSum, line) => lineSum + Number(line.quantity), 0), 0),
  }), [filtered]);
  const activeSale = filtered.find((sale) => sale.id === selected) ?? sales.find((sale) => sale.id === selected) ?? null;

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
        <article><span>GROSS SALES</span><strong>{loading ? "—" : `KES ${money(totals.amount)}`}</strong><small>Completed transaction totals</small></article>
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
          <div className={styles.detailHead}><div><p className={styles.eyebrow}>TRANSACTION DETAIL</p><h2 id="sale-detail-title">Receipt</h2><span>{activeSale.receiptNo}</span></div><button className={styles.close} onClick={() => setSelected(null)} aria-label="Close receipt details">×</button></div>
          <div className={styles.detailMeta}><div><span>DATE</span><strong>{dateLabel(activeSale.createdAt)}</strong></div><div><span>CUSTOMER</span><strong>{activeSale.customer?.displayName ?? "Walk-in customer"}</strong></div><div><span>STATUS</span><strong>{activeSale.status}</strong></div></div>
          <h3>Items sold</h3><div className={styles.detailLines}>{activeSale.lines.map((line, index) => <div key={`${line.product.sku}-${index}`}><span><strong>{line.product.name}</strong><small>{line.product.sku} · {line.quantity} × KES {money(line.unitPrice)}</small>{line.lotAllocations.length > 0 && <small>Lots: {line.lotAllocations.map(allocation => allocation.lotCode + " (" + allocation.quantity + ")" + (allocation.expiryDate ? " · exp " + new Date(allocation.expiryDate).toLocaleDateString() : "")).join(", ")}</small>}</span><strong>KES {money(line.lineTotal)}</strong></div>)}</div>
          <div className={styles.breakdown}><div><span>Subtotal</span><strong>KES {money(activeSale.subtotal)}</strong></div><div><span>Tax</span><strong>KES {money(activeSale.taxTotal)}</strong></div>{Number(activeSale.promotionDiscount) > 0 && <div><span>Promotion discount</span><strong>− KES {money(activeSale.promotionDiscount)}</strong></div>}{Number(activeSale.loyaltyDiscount) > 0 && <div><span>Loyalty discount ({activeSale.loyaltyPointsRedeemed} points)</span><strong>− KES {money(activeSale.loyaltyDiscount)}</strong></div>}<div className={styles.total}><span>Total</span><strong>KES {money(activeSale.grandTotal)}</strong></div></div>
          <h3>Payments</h3><div className={styles.paymentLines}>{activeSale.payments.map((payment, index) => <div key={index}><span><strong>{payment.method.replace(/_/g, " ")}</strong><small>{payment.reference || "No payment reference recorded"}</small></span><strong>KES {money(payment.amount)}</strong></div>)}</div>
          <p className={styles.detailNote}>This screen is read-only. Refunds, void approvals and receipt reprints are not enabled here yet.</p>
        </section>
      </div>}
    </main>
  );
}
