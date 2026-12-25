"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./promotions.module.css";

type Promotion = {
  id: string; name: string; code: string | null; discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  discountValue: string; minimumSubtotal: string; maximumDiscount: string | null;
  startsAt: string; endsAt: string | null; usageLimit: number | null; active: boolean; redeemedCount: number; products: { id: string; name: string; sku: string }[];
};
const money = (value: string | number) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const localDateTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function Promotions({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/promotions`, [organizationSlug, branchId]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);\n  const [products, setProducts] = useState<{ id: string; name: string; sku: string }[]>([]);\n  const [productIds, setProductIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalPromotions, setTotalPromotions] = useState(0);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [discountType, setDiscountType] = useState<"PERCENTAGE" | "FIXED_AMOUNT">("PERCENTAGE");
  const [discountValue, setDiscountValue] = useState("10");
  const [minimumSubtotal, setMinimumSubtotal] = useState("0");
  const [maximumDiscount, setMaximumDiscount] = useState("");
  const [startsAt, setStartsAt] = useState(() => localDateTime(new Date()));
  const [endsAt, setEndsAt] = useState("");
  const [usageLimit, setUsageLimit] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ page: "1" });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`${base}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load promotions");
      setPromotions(data.promotions || []);
      setHasMore(Boolean(data.hasMore));
      setTotalPromotions(Number(data.total) || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load promotions");
    } finally { setLoading(false); }
  }, [base, search]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);\n  useEffect(() => {\n    let cancelled = false;\n    fetch(`${base.replace(/promotions$/, "products")}?page=1`, { cache: "no-store" })\n      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Unable to load products"); return data; })\n      .then(data => { if (!cancelled) setProducts(Array.isArray(data.products) ? data.products.map((p: { id: string; name: string; sku: string }) => ({ id: p.id, name: p.name, sku: p.sku })) : []); })\n      .catch(() => { if (!cancelled) setProducts([]); });\n    return () => { cancelled = true; };\n  }, [base]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(promotions.length / 50) + 1) });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`${base}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more promotions");
      setPromotions(current => {
        const ids = new Set(current.map(promotion => promotion.id));
        return [...current, ...(Array.isArray(data.promotions) ? data.promotions.filter((promotion: Promotion) => !ids.has(promotion.id)) : [])];
      });
      setHasMore(Boolean(data.hasMore));
      setTotalPromotions(Number(data.total) || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load more promotions");
    } finally { setLoadingMore(false); }
  }, [base, promotions.length, search, loadingMore, hasMore]);

  async function createPromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(base, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, code: code.trim().toUpperCase(), discountType, discountValue,
          minimumSubtotal, maximumDiscount: maximumDiscount || null,
          startsAt: new Date(startsAt).toISOString(), endsAt: endsAt ? new Date(endsAt).toISOString() : null,
          usageLimit: usageLimit ? Number(usageLimit) : null, productIds,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Promotion could not be created");
      setName(""); setCode(""); setProductIds([]); setDiscountValue("10"); setMinimumSubtotal("0"); setMaximumDiscount(""); setEndsAt(""); setUsageLimit("");
      setNotice("Promotion created. It can now be applied at POS checkout.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Promotion could not be created");
    } finally { setSaving(false); }
  }

  async function togglePromotion(promotion: Promotion) {
    setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/${encodeURIComponent(promotion.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !promotion.active }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update promotion");
      setNotice(promotion.active ? "Promotion deactivated." : "Promotion activated.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update promotion");
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`} className={styles.back}>← Back to checkout</Link><p className={styles.eyebrow}>ORGANIZATION SALES TOOLS</p><h1>Promotions & offers</h1><p className={styles.subtitle}>Create discount codes, set eligibility rules and monitor redemptions across your organization.</p></div>
        <div className={styles.headerMeta}><strong>{totalPromotions}</strong><span>promotion rules</span></div>
      </header>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.success} role="status">{notice}</div>}
      <div className={styles.layout}>
        <section className={styles.formCard}>
          <div className={styles.sectionHeading}><span className={styles.eyebrow}>NEW OFFER</span><h2>Create a promotion</h2><p>Discounts are calculated on the server and recorded with the sale.</p></div>
          <form onSubmit={createPromotion}>
            <label>Promotion name<input value={name} onChange={e => setName(e.target.value)} required minLength={2} maxLength={100} placeholder="Weekend special" /></label>
            <label>Checkout code<input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} required minLength={3} maxLength={40} placeholder="WEEKEND10" /></label>
            <div className={styles.two}>
              <label>Discount type<select value={discountType} onChange={e => setDiscountType(e.target.value as "PERCENTAGE" | "FIXED_AMOUNT")}><option value="PERCENTAGE">Percentage (%)</option><option value="FIXED_AMOUNT">Fixed amount (KES)</option></select></label>
              <label>{discountType === "PERCENTAGE" ? "Discount (%)" : "Discount (KES)"}<input type="number" min="0.01" max={discountType === "PERCENTAGE" ? "100" : undefined} step="0.01" value={discountValue} onChange={e => setDiscountValue(e.target.value)} required /></label>
            </div>
            <div className={styles.two}>
              <label>Minimum sale subtotal (KES)<input type="number" min="0" step="0.01" value={minimumSubtotal} onChange={e => setMinimumSubtotal(e.target.value)} /></label>
              <label>Maximum discount (KES)<input type="number" min="0.01" step="0.01" value={maximumDiscount} onChange={e => setMaximumDiscount(e.target.value)} placeholder="No cap" /></label>
            </div>
            <div className={styles.two}>
              <label>Starts at<input type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} required /></label>
              <label>Ends at (optional)<input type="datetime-local" value={endsAt} min={startsAt} onChange={e => setEndsAt(e.target.value)} /></label>
            </div>
            <label>Eligible products (optional)<select multiple value={productIds} onChange={e => setProductIds(Array.from(e.target.selectedOptions, option => option.value))} size={Math.min(6, Math.max(3, products.length))} aria-label="Eligible products"><option value="" disabled>Select one or more products; leave empty for all products</option>{products.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}</select><small>Hold Ctrl (Windows) or Command (Mac) to select multiple products. No selection applies the offer to all products.</small></label>\n            <label>Maximum redemptions (optional)<input type="number" min="1" step="1" value={usageLimit} onChange={e => setUsageLimit(e.target.value)} placeholder="Unlimited" /></label>
            <button className={styles.submit} type="submit" disabled={saving}>{saving ? "Creating…" : "Create promotion"}</button>
          </form>
        </section>
        <section className={styles.listCard}>
          <div className={styles.sectionHeading}><span className={styles.eyebrow}>OFFER REGISTER</span><h2>Organization promotions</h2><p>Promotion codes can be applied during branch checkout.</p></div>
          <div className={styles.directoryTools}><span>{promotions.length} loaded · {totalPromotions} total</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search promotion name or code…" aria-label="Search promotions" /></div>
          {loading ? <div className={styles.empty}>Loading promotions…</div> : promotions.length === 0 ? <div className={styles.empty}>No promotions created yet. Create the first offer using the form.</div> :
            <div className={styles.list}>{promotions.map(promotion => {
              const expired = promotion.endsAt ? new Date(promotion.endsAt) < new Date() : false;
              const scheduled = new Date(promotion.startsAt) > new Date();
              const capped = promotion.usageLimit !== null && promotion.redeemedCount >= promotion.usageLimit;
              return <article className={styles.promotion} key={promotion.id}>
                <div className={styles.promotionTop}><div><h3>{promotion.name}</h3><span className={styles.code}>{promotion.code}</span></div><span className={promotion.active && !expired && !capped ? styles.active : styles.inactive}>{!promotion.active ? "Inactive" : expired ? "Expired" : capped ? "Limit reached" : scheduled ? "Scheduled" : "Active"}</span></div>
                <div className={styles.discount}>{promotion.discountType === "PERCENTAGE" ? `${money(promotion.discountValue)}% off` : `KES ${money(promotion.discountValue)} off`}</div>
                <div className={styles.meta}><span>Minimum: KES {money(promotion.minimumSubtotal)}</span><span>Maximum: {promotion.maximumDiscount ? `KES ${money(promotion.maximumDiscount)}` : "No cap"}</span></div>
                <div className={styles.meta}><span>Redeemed: {promotion.redeemedCount}{promotion.usageLimit ? ` / ${promotion.usageLimit}` : ""}</span><span>Starts: {new Date(promotion.startsAt).toLocaleString()}</span></div>\n                <p className={styles.date}>Applies to: {promotion.products?.length ? promotion.products.map(product => product.name).join(", ") : "All products"}</p>
                {promotion.endsAt && <p className={styles.date}>Ends: {new Date(promotion.endsAt).toLocaleString()}</p>}
                <button type="button" className={styles.toggle} onClick={() => void togglePromotion(promotion)}>{promotion.active ? "Deactivate offer" : "Activate offer"}</button>
              </article>;
            })}</div>}
          {hasMore && <div className={styles.loadMore}><button type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : `Load more promotions · ${Math.max(0, totalPromotions - promotions.length)} remaining`}</button></div>}
        </section>
      </div>
      <p className={styles.note}>Promotions apply organization-wide. Product selections restrict the discount to those products; leaving the selection empty applies it to all products. Automatic offers, branch-specific targeting, product exclusions, customer-specific eligibility, stacking priorities and campaign messaging are not yet included.</p>
    </main>
  );
}
