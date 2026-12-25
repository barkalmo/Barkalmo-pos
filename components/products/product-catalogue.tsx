"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./product-catalogue.module.css";

type Product = {
  id: string; name: string; sku: string; description: string | null;
  unitPrice: string; unitOfMeasure: string; quantityScale: number;
  trackInventory: boolean; status: string; branchStock: string;
  codes: { id?: string; value: string; type: string }[];
};

const UNITS = ["EACH", "KILOGRAM", "GRAM", "LITRE", "MILLILITRE", "METRE", "CENTIMETRE", "PACK", "BOX"];

function money(value: string) {
  return Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function ProductCatalogue({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalProducts, setTotalProducts] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState("EACH");
  const [precision, setPrecision] = useState("0");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [trackInventory, setTrackInventory] = useState(true);

  const load = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ page: "1" });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`${base}/products?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load products");
      setProducts(data.products || []);
      setHasMore(Boolean(data.hasMore));
      setTotalProducts(Number(data.total) || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load products");
    } finally { setLoading(false); }
  }, [base, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(products.length / 50) + 1) });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`${base}/products?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more products");
      setProducts(current => {
        const ids = new Set(current.map(product => product.id));
        return [...current, ...(Array.isArray(data.products) ? data.products.filter((product: Product) => !ids.has(product.id)) : [])];
      });
      setHasMore(Boolean(data.hasMore));
      setTotalProducts(Number(data.total) || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load more products");
    } finally { setLoadingMore(false); }
  }, [base, products.length, search, loadingMore, hasMore]);

  const filtered = products;

  async function createProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, sku, unitPrice: price, unitOfMeasure: unit,
          quantityScale: Number(precision), trackInventory, description,
          codes: code.trim() ? [{ value: code.trim(), type: "BARCODE" }] : [],
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create product");
      setName(""); setSku(""); setPrice(""); setCode(""); setDescription("");
      setNotice("Product created and added to this organisation's catalogue.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to create product");
    } finally { setSaving(false); }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <div className={styles.links}><Link href="/">← Workspace overview</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`}>Open checkout →</Link></div>
          <span className={styles.eyebrow}>ORGANISATION CATALOGUE</span>
          <h1>Products</h1>
          <p>Manage the items shared by checkout, inventory and your online store.</p>
        </div>
        <div className={styles.count}><strong>{totalProducts}</strong><span>catalogue items</span></div>
      </header>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.notice} role="status">{notice}</div>}

      <div className={styles.layout}>
        <section className={styles.panel}>
          <div className={styles.panelTitle}><div><span className={styles.eyebrow}>PRODUCT DIRECTORY</span><h2>Catalogue</h2></div><span className={styles.pill}>{filtered.length} loaded · {totalProducts} total</span></div>
          <input className={styles.search} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product, SKU or barcode…" aria-label="Search products" />
          {loading ? <p className={styles.empty}>Loading catalogue…</p> : filtered.length === 0 ? <p className={styles.empty}>No products found. Add the first product using the form.</p> : (
            <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>SKU</th><th>Price</th><th>Unit</th><th>Branch stock</th><th>Status</th></tr></thead>
              <tbody>{filtered.map((product) => <tr key={product.id}><td><strong>{product.name}</strong><small>{product.codes.map((item) => item.value).join(", ") || "No barcode"}</small></td><td className={styles.mono}>{product.sku}</td><td>KES {money(product.unitPrice)}</td><td>{product.unitOfMeasure}</td><td>{product.trackInventory ? product.branchStock : "Not tracked"}</td><td><span className={styles.status}>{product.status}</span></td></tr>)}</tbody>
            </table></div>
          )}
          {hasMore && <div className={styles.loadMore}><button type="button" className={styles.loadButton} onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : `Load more products · ${Math.max(0, totalProducts - products.length)} remaining`}</button></div>}
          <p className={styles.footnote}>Prices are stored in the organisation catalogue. Stock quantities are branch-specific.</p>
        </section>

        <section className={styles.panel}>
          <span className={styles.eyebrow}>NEW CATALOGUE ITEM</span><h2>Add a product</h2>
          <form className={styles.form} onSubmit={createProduct}>
            <label>Product name<input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Maize flour 2 kg" /></label>
            <label>SKU<input required maxLength={64} value={sku} onChange={(event) => setSku(event.target.value.toUpperCase())} placeholder="e.g. FLOUR-2KG" /></label>
            <label>Unit price (KES)<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={price} onChange={(event) => setPrice(event.target.value)} placeholder="0.00" /></label>
            <div className={styles.two}>
              <label>Unit of measure<select value={unit} onChange={(event) => setUnit(event.target.value)}>{UNITS.map((item) => <option key={item} value={item}>{item.replace("_", " ")}</option>)}</select></label>
              <label>Quantity precision<select value={precision} onChange={(event) => setPrecision(event.target.value)}><option value="0">Whole units</option><option value="1">1 decimal</option><option value="2">2 decimals</option><option value="3">3 decimals</option></select></label>
            </div>
            <label>Barcode (optional)<input maxLength={128} value={code} onChange={(event) => setCode(event.target.value)} placeholder="Scan or type barcode" /></label>
            <label>Description (optional)<textarea maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Product details" /></label>
            <label className={styles.check}><input type="checkbox" checked={trackInventory} onChange={(event) => setTrackInventory(event.target.checked)} /> Track inventory for this product</label>
            <button disabled={saving}>{saving ? "Saving product…" : "Create product"}</button>
          </form>
          <p className={styles.footnote}>Creating a product requires the organisation&apos;s products.manage permission.</p>
        </section>
      </div>
    </main>
  );
}
