"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./reports-dashboard.module.css";

type ReportData = {
  organization: { currencyCode: string; timeZone: string };
  branch: { id: string; name: string };
  range: { from: string; to: string };
  sales: { transactions: number; subtotal: string; tax: string; gross: string; returns: string; net: string };
  dailySales: { day: string; transactions: number; net: string }[];
  paymentMix: { method: string; amount: string; transactions: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: string; revenue: string }[];
  finance: { income: string; expenses: string };
};

const money = (value: string | number, currencyCode: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency: currencyCode, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
const dateLabel = (value: string) =>
  new Intl.DateTimeFormat("en", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${value}T12:00:00.000Z`));

function csvCell(value: string | number) {
  const text = String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function ReportsDashboard({
  organizationSlug,
  branchId,
}: {
  organizationSlug: string;
  branchId: string;
}) {
  const endpoint = useMemo(
    () => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/reports`,
    [organizationSlug, branchId],
  );
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const query = params.size ? `?${params.toString()}` : "";
      const response = await fetch(`${endpoint}${query}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load reports for this branch.");
      const report = result as ReportData;
      setData(report);
      if (!from) setFrom(report.range.from);
      if (!to) setTo(report.range.to);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load reports.");
      if (!quiet) setData(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [endpoint, from, to]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) return load();
      return undefined;
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const maxDailyNet = Math.max(1, ...((data?.dailySales ?? []).map((item) => Number(item.net))));
  const financeNet = Number(data?.finance.income ?? 0) - Number(data?.finance.expenses ?? 0);

  function exportCsv() {
    if (!data) return;
    const rows: (string | number)[][] = [
      ["Barkalmo Cloud POS — Branch report"],
      ["Branch", data.branch.name],
      ["From", data.range.from],
      ["To", data.range.to],
      [],
      ["Sales summary"],
      ["Transactions", data.sales.transactions],
      ["Original subtotal", data.sales.subtotal],
      ["Original tax", data.sales.tax],
      ["Gross sales before returns", data.sales.gross],
      ["Returns and refunds", data.sales.returns],
      ["Net sales", data.sales.net],
      [],
      ["Daily sales"],
      ["Date", "Transactions", "Net sales"],
      ...data.dailySales.map((item) => [item.day, item.transactions, item.net]),
      [],
      ["Payment mix"],
      ["Method", "Transactions", "Amount"],
      ...data.paymentMix.map((item) => [item.method, item.transactions, item.amount]),
      [],
      ["Top products"],
      ["Product", "SKU", "Quantity", "Revenue"],
      ...data.topProducts.map((item) => [item.name, item.sku, item.quantity, item.revenue]),
      [],
      ["Finance ledger (active entries)"],
      ["Income", data.finance.income],
      ["Expenses", data.finance.expenses],
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `barkalmo-branch-report-${from}-to-${to}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <div className={styles.breadcrumbs}>
            <Link href="/">Workspace</Link><span>/</span><span>Management</span><span>/</span><strong>Reports</strong>
          </div>
          <p className={styles.eyebrow}>BRANCH PERFORMANCE</p>
          <h1>Reports</h1>
          <p className={styles.subtitle}>
            Net sales after returns, payment mix, best-selling products and finance ledger totals for {data?.branch.name ?? "this branch"}.
          </p>
        </div>
        <div className={styles.actions}>
          <button className={styles.secondary} onClick={() => void load(true)} disabled={refreshing || loading}>
            {refreshing ? "Refreshing…" : "↻ Refresh"}
          </button>
          <button className={styles.primary} onClick={exportCsv} disabled={!data || loading}>Export CSV ↓</button>
        </div>
      </header>

      <section className={styles.filters} aria-label="Report date range">
        <label>From<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
        <span>Dates use the organization time zone · Maximum range: 366 days</span>
      </section>

      {error && <div className={styles.error} role="alert"><strong>Reports could not be loaded.</strong><span>{error}</span><button onClick={() => void load()}>Try again</button></div>}

      <section className={styles.metrics} aria-label="Sales summary">
        <article><span>RECEIPTS</span><strong>{loading ? "—" : (data?.sales.transactions ?? 0).toLocaleString("en-KE")}</strong><small>Including returned receipts</small></article>
        <article><span>NET SALES</span><strong>{loading ? "—" : money(data?.sales.net ?? "0", data?.organization.currencyCode ?? "KES")}</strong><small>Returns: {money(data?.sales.returns ?? "0", data?.organization.currencyCode ?? "KES")}</small></article>
        <article><span>FINANCE INCOME</span><strong>{loading ? "—" : money(data?.finance.income ?? "0", data?.organization.currencyCode ?? "KES")}</strong><small>Active ledger entries</small></article>
        <article><span>FINANCE EXPENSES</span><strong>{loading ? "—" : money(data?.finance.expenses ?? "0", data?.organization.currencyCode ?? "KES")}</strong><small>Active ledger entries</small></article>
      </section>

      <div className={styles.grid}>
        <section className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>SALES TREND</p><h2>Daily net sales</h2></div></div>
          {loading ? <p className={styles.empty}>Loading report data…</p> : !data?.dailySales.length ? <p className={styles.empty}>No completed sales in this date range.</p> : (
            <div className={styles.chart} role="img" aria-label="Daily net sales bar chart">
              {data.dailySales.map((item) => (
                <div className={styles.barColumn} key={item.day}>
                  <strong>{money(item.net, data?.organization.currencyCode ?? "KES")}</strong>
                  <div className={styles.barTrack}><span style={{ height: `${Math.max(3, Number(item.net) / maxDailyNet * 100)}%` }} /></div>
                  <small>{dateLabel(item.day)}</small>
                  <small>{item.transactions} tx</small>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>TENDER BREAKDOWN</p><h2>Payment mix</h2></div></div>
          {loading ? <p className={styles.empty}>Loading payment totals…</p> : !data?.paymentMix.length ? <p className={styles.empty}>No payment records in this date range.</p> : (
            <div className={styles.list}>
              {data.paymentMix.map((item) => (
                <div className={styles.listRow} key={item.method}>
                  <span><strong>{item.method.replace(/_/g, " ")}</strong><small>{item.transactions} transactions</small></span>
                  <strong>{money(item.amount, data?.organization.currencyCode ?? "KES")}</strong>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>PRODUCT PERFORMANCE</p><h2>Top 10 products</h2></div></div>
          {loading ? <p className={styles.empty}>Loading product totals…</p> : !data?.topProducts.length ? <p className={styles.empty}>No product sales in this date range.</p> : (
            <div className={styles.tableWrap}><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>QTY</th><th className={styles.amount}>REVENUE</th></tr></thead><tbody>
              {data.topProducts.map((item) => <tr key={item.productId}><td><strong>{item.name}</strong></td><td>{item.sku}</td><td>{Number(item.quantity).toLocaleString("en-KE")}</td><td className={styles.amount}>{money(item.revenue, data?.organization.currencyCode ?? "KES")}</td></tr>)}
            </tbody></table></div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeading}><div><p className={styles.eyebrow}>FINANCE LEDGER</p><h2>Income and expenses</h2></div></div>
          {loading ? <p className={styles.empty}>Loading finance totals…</p> : (
            <div className={styles.financeSummary}>
              <div><span>Income</span><strong>{money(data?.finance.income ?? "0", data?.organization.currencyCode ?? "KES")}</strong></div>
              <div><span>Expenses</span><strong>{money(data?.finance.expenses ?? "0", data?.organization.currencyCode ?? "KES")}</strong></div>
              <div className={styles.net}><span>Net ledger movement</span><strong>{money(financeNet, data?.organization.currencyCode ?? "KES")}</strong></div>
              <small>Voided entries are excluded. Ledger totals are shown separately from sales and are not added to gross sales.</small>
            </div>
          )}
        </section>
      </div>
      <p className={styles.note}>All figures are limited to the selected organization and branch. Sales include completed receipts and recorded return adjustments; finance totals include active income and expense entries.</p>
    </main>
  );
}
