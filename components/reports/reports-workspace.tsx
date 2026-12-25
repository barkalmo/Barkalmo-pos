"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./reports-workspace.module.css";

type Report = {
  range: { from: string; to: string };
  summary: { transactions: number; grossSales: string; averageTransaction: string };
  daily: { date: string; transactions: number; grossSales: string }[];
  paymentMix: { method: string; total: string; transactions: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: string; grossTotal: string; transactions: number }[];
  stock: { trackedProducts: number; totalUnits: string; zeroStockProducts: number; balances: { id: string; name: string; sku: string; unitOfMeasure: string; quantity: string }[] };
};
const money = (value: string | number) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateLabel = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-KE", { day: "numeric", month: "short" });

export function ReportsWorkspace({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/reports`, [organizationSlug, branchId]);
  const [report, setReport] = useState<Report | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`${endpoint}${params.size ? `?${params.toString()}` : ""}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to generate reports.");
      setReport(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to generate reports.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [endpoint, from, to]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const maxDaily = Math.max(1, ...(report?.daily.map(day => Number(day.grossSales)) ?? [1]));
  const maxProduct = Math.max(1, ...(report?.topProducts.map(item => Number(item.grossTotal)) ?? [1]));
  const maxPayment = Math.max(1, ...(report?.paymentMix.map(item => Number(item.total)) ?? [1]));
  const stockSorted = useMemo(() => [...(report?.stock.balances ?? [])].sort((a,b) => Number(a.quantity)-Number(b.quantity)).slice(0,8), [report]);

  return <main className={styles.page}>
    <header className={styles.header}>
      <div><Link href="/" className={styles.back}>← Workspace overview</Link><p className={styles.eyebrow}>BUSINESS INTELLIGENCE</p><h1>Branch reports</h1><p className={styles.subtitle}>Sales performance, payment mix, best-selling products and current stock for this branch.</p></div>
      <div className={styles.actions}><Link className={styles.secondary} href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/sales`}>Sales register ↗</Link><button className={styles.primary} onClick={() => void load(true)} disabled={refreshing}>{refreshing ? "Refreshing…" : "↻ Refresh"}</button></div>
    </header>
    <section className={styles.range}>
      <div><span className={styles.eyebrow}>REPORT PERIOD</span><strong>{report ? `${dateLabel(report.range.from)} – ${dateLabel(report.range.to)}` : "Last 7 days by default"}</strong></div>
      <label>From<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
      {(from || to) && <button className={styles.clear} onClick={() => { setFrom(""); setTo(""); }}>Reset period</button>}
    </section>
    {error && <div className={styles.error} role="alert"><strong>Report unavailable.</strong><span>{error}</span><button onClick={() => void load()}>Try again</button></div>}
    <section className={styles.metrics}>
      <article><span>GROSS SALES</span><strong>{loading ? "—" : `KES ${money(report?.summary.grossSales ?? "0")}`}</strong><small>Completed transactions only</small></article>
      <article><span>TRANSACTIONS</span><strong>{loading ? "—" : (report?.summary.transactions ?? 0).toLocaleString("en-KE")}</strong><small>Completed receipts</small></article>
      <article><span>AVERAGE TRANSACTION</span><strong>{loading ? "—" : `KES ${money(report?.summary.averageTransaction ?? "0")}`}</strong><small>Gross sales divided by receipts</small></article>
      <article><span>ZERO-STOCK ITEMS</span><strong>{loading ? "—" : report?.stock.zeroStockProducts ?? 0}</strong><small>Tracked products with no recorded stock</small></article>
    </section>
    {loading && !report ? <div className={styles.loading}>Building your branch report…</div> : report && <>
      <section className={styles.grid}>
        <article className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>SALES TREND</p><h2>Daily gross sales</h2></div><span>{report.daily.length} active days</span></div>
          {report.daily.length === 0 ? <div className={styles.empty}>No completed sales in this period.</div> : <div className={styles.chart}>{report.daily.map(day => <div className={styles.barColumn} key={day.date}><strong>KES {money(day.grossSales)}</strong><div className={styles.barTrack}><i style={{ height: `${Math.max(3, Number(day.grossSales) / maxDaily * 100)}%` }} /></div><span>{dateLabel(day.date)}</span></div>)}</div>}
        </article>
        <article className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>TENDER BREAKDOWN</p><h2>Payment methods</h2></div></div>
          {report.paymentMix.length === 0 ? <div className={styles.empty}>No payment records in this period.</div> : <div className={styles.list}>{report.paymentMix.map(item => <div className={styles.listItem} key={item.method}><div className={styles.listTop}><strong>{item.method.replace(/_/g, " ")}</strong><b>KES {money(item.total)}</b></div><div className={styles.progress}><i style={{ width: `${Number(item.total) / maxPayment * 100}%` }} /></div><small>{item.transactions} receipts</small></div>)}</div>}
        </article>
      </section>
      <section className={styles.grid}>
        <article className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>PRODUCT PERFORMANCE</p><h2>Top-selling products</h2></div><span>By gross line value</span></div>
          {report.topProducts.length === 0 ? <div className={styles.empty}>Product performance will appear after completed sales.</div> : <div className={styles.list}>{report.topProducts.map((item,index) => <div className={styles.productItem} key={item.productId}><span className={styles.rank}>{String(index+1).padStart(2,"0")}</span><div className={styles.productMain}><div className={styles.listTop}><strong>{item.name}</strong><b>KES {money(item.grossTotal)}</b></div><small>{item.sku} · {Number(item.quantity).toLocaleString("en-KE")} units · {item.transactions} receipts</small><div className={styles.progress}><i style={{ width: `${Number(item.grossTotal) / maxProduct * 100}%` }} /></div></div></div>)}</div>}
        </article>
        <article className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>INVENTORY SNAPSHOT</p><h2>Lowest stock balances</h2></div><span>{report.stock.trackedProducts} tracked SKUs</span></div>
          {stockSorted.length === 0 ? <div className={styles.empty}>No inventory-tracked products are configured.</div> : <div className={styles.stockList}>{stockSorted.map(item => <div className={styles.stockRow} key={item.id}><span><strong>{item.name}</strong><small>{item.sku} · {item.unitOfMeasure.replace(/_/g," ").toLowerCase()}</small></span><b className={Number(item.quantity) === 0 ? styles.zero : ""}>{Number(item.quantity).toLocaleString("en-KE",{maximumFractionDigits:3})}</b></div>)}</div>}
          <div className={styles.stockFoot}><span>Total recorded units</span><strong>{Number(report.stock.totalUnits).toLocaleString("en-KE",{maximumFractionDigits:3})}</strong></div>
        </article>
      </section>
      <p className={styles.footnote}>Reports are limited to the selected branch and completed sales. Gross sales are before any separate accounting adjustments. Stock figures are current balances, not historical balances for the selected report period.</p>
    </>}
  </main>;
}
