"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./lot-expiry-monitor.module.css";

type Lot = {
  id: string; lotCode: string; expiryDate: string; daysToExpiry: number; status: string;
  receivedQuantity: string; remainingQuantity: string; product: { name: string; sku: string; unitOfMeasure: string };
  supplierName: string | null; purchaseOrderNumber: string | null;
};

export function LotExpiryMonitor({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const [horizonDays, setHorizonDays] = useState("30");
  const [lots, setLots] = useState<Lot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/inventory/lots`, [organizationSlug, branchId]);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`${endpoint}?horizonDays=${encodeURIComponent(horizonDays)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load expiry report");
      setLots(data.lots || []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load expiry report"); }
    finally { setLoading(false); }
  }, [endpoint, horizonDays]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  const expired = lots.filter(lot => lot.status === "EXPIRED").length;
  const soon = lots.filter(lot => lot.status !== "EXPIRED").length;

  return <section className={styles.panel}>
    <header className={styles.header}>
      <div><span className={styles.eyebrow}>BATCH CONTROL</span><h2>Lot & expiry monitoring</h2><p>Remaining stock by batch, including expired and approaching expiry dates.</p></div>
      <label>Show next days<select value={horizonDays} onChange={event => setHorizonDays(event.target.value)}><option value="0">Today only</option><option value="7">7 days</option><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></label>
    </header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.metrics}><div><span>Lots listed</span><strong>{loading ? "—" : lots.length}</strong></div><div><span>Expired lots</span><strong>{loading ? "—" : expired}</strong></div><div><span>Not yet expired</span><strong>{loading ? "—" : soon}</strong></div></div>
    {loading ? <div className={styles.empty}>Loading lot expiry details…</div> : lots.length === 0 ? <div className={styles.empty}>No remaining lots expire within this reporting window.</div> : <div className={styles.tableWrap}><table><thead><tr><th>Product / SKU</th><th>Lot</th><th>Expiry</th><th>Remaining</th><th>Supplier / PO</th><th>Status</th></tr></thead><tbody>{lots.map(lot => <tr key={lot.id}><td><strong>{lot.product.name}</strong><small>{lot.product.sku}</small></td><td className={styles.code}>{lot.lotCode}</td><td>{new Date(lot.expiryDate).toLocaleDateString()}</td><td><strong>{Number(lot.remainingQuantity).toLocaleString("en-KE", { maximumFractionDigits: 3 })}</strong> {lot.product.unitOfMeasure.toLowerCase()}</td><td>{lot.supplierName || "—"}<small>{lot.purchaseOrderNumber || "Manual / legacy stock"}</small></td><td><span className={lot.status === "EXPIRED" ? styles.expired : styles.soon}>{lot.status === "EXPIRED" ? "Expired" : lot.daysToExpiry === 0 ? "Expires today" : `${lot.daysToExpiry} days left`}</span></td></tr>)}</tbody></table></div>}
    <p className={styles.note}>Checkout allocates available lots by FEFO (first-expiry, first-out) and blocks expired lots. Legacy stock is carried forward as an undated lot and is allocated after dated stock.</p>
  </section>;
}
