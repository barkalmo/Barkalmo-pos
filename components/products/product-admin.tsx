"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./product-admin.module.css";

type ProductCode = { id?: string; value: string; type: "BARCODE" | "PLU" | "ALTERNATE" };
type Product = {
  id: string; name: string; sku: string; description: string | null; unitPrice: string;
  unitOfMeasure: string; quantityScale: number; trackInventory: boolean; status: string;
  branchStock: string; codes: ProductCode[];
};

const UNITS = ["EACH", "KILOGRAM", "GRAM", "LITRE", "MILLILITRE", "METRE", "CENTIMETRE", "PACK", "BOX"];
const CODE_TYPES = ["BARCODE", "PLU", "ALTERNATE"] as const;

export function ProductAdmin({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/products`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState("EACH");
  const [scale, setScale] = useState("0");
  const [trackInventory, setTrackInventory] = useState(true);
  const [codes, setCodes] = useState<ProductCode[]>([]);
  const [codeValue, setCodeValue] = useState("");
  const [codeType, setCodeType] = useState<ProductCode["type"]>("BARCODE");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load the product catalogue");
      setProducts(data.products || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load the product catalogue");
    } finally { setLoading(false); }
  }, [endpoint]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return products;
    return products.filter((product) =>
      [product.name, product.sku, ...product.codes.map((code) => code.value)].some((value) => value.toLowerCase().includes(needle)),
    );
  }, [products, query]);

  function addCode() {
    const value = codeValue.trim();
    if (!value) return;
    if (codes.some((code) => code.value.toLowerCase() === value.toLowerCase())) {
      setError("That product code is already in this form.");
      return;
    }
    setCodes((current) => [...current, { value, type: codeType }]);
    setCodeValue("");
    setError("");
  }

  async function createProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(), sku: sku.trim().toUpperCase(), description: description.trim() || null,
          unitPrice: price, unitOfMeasure: unit, quantityScale: Number(scale), trackInventory, codes,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Product could not be saved");
      setProducts((current) => [...current, { ...data.product, branchStock: "0" }].sort((a, b) => a.name.localeCompare(b.name)));
      setName(""); setSku(""); setDescription(""); setPrice(""); setUnit("EACH"); setScale("0");
      setTrackInventory(true); setCodes([]); setCodeValue(""); setFormOpen(false);
      setNotice(`${data.product.name} was added to the organization catalogue.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Product could not be saved");
    } finally { setSaving(false); }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <Link href="/" className={styles.back}>← Workspace overview</Link>
          <p className={styles.eyebrow}>CATALOGUE MANAGEMENT</p>
          <h1>Products</h1>
          <p className={styles.subtitle}>Manage the organization’s shared product records, selling units, prices and item identifiers.</p>
        </div>
        <button className={styles.primary} type="button" onClick={() => { setFormOpen((open) => !open); setError(""); }}>
          {formOpen ? "Close form" : "+ Add product"}
        </button>
      </header>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.success} role="status">{notice}</div>}

      {formOpen && (
        <section className={styles.formPanel}>
          <div className={styles.formHeading}><div><span className={styles.eyebrow}>NEW CATALOGUE ITEM</span><h2>Product details</h2></div><span className={styles.required}>* Required fields</span></div>
          <form onSubmit={createProduct} className={styles.form}>
            <div className={styles.fields}>
              <label>Product name *<input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Fresh milk" /></label>
              <label>SKU *<input required maxLength={64} value={sku} onChange={(e) => setSku(e.target.value.toUpperCase())} placeholder="e.g. MILK-001" pattern="[A-Za-z0-9][A-Za-z0-9._/-]{0,63}" /></label>
              <label>Unit selling price (KES) *<input required type="number" min="0" max="9999999999999999" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
              <label>Selling unit *<select value={unit} onChange={(e) => setUnit(e.target.value)}>{UNITS.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase())}</option>)}</select></label>
              <label>Quantity precision<select value={scale} onChange={(e) => setScale(e.target.value)}><option value="0">Whole units</option><option value="1">1 decimal place</option><option value="2">2 decimal places</option><option value="3">3 decimal places</option></select></label>
              <label className={styles.description}>Description<input maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional product details" /></label>
            </div>
            <section className={styles.codes}>
              <div><h3>Barcodes, PLUs and alternate codes</h3><p>Attach identifiers used by scanners, scales or manual product lookup.</p></div>
              <div className={styles.codeEntry}>
                <select aria-label="Product code type" value={codeType} onChange={(e) => setCodeType(e.target.value as ProductCode["type"])}>{CODE_TYPES.map((value) => <option key={value}>{value}</option>)}</select>
                <input aria-label="Product code value" maxLength={128} value={codeValue} onChange={(e) => setCodeValue(e.target.value)} placeholder="Scan or enter code" />
                <button type="button" className={styles.secondary} onClick={addCode} disabled={!codeValue.trim()}>Add code</button>
              </div>
              {codes.length > 0 && <ul className={styles.codeList}>{codes.map((code, index) => <li key={code.value}><span>{code.type}</span><strong>{code.value}</strong><button type="button" aria-label={`Remove ${code.value}`} onClick={() => setCodes((current) => current.filter((_, i) => i !== index))}>×</button></li>)}</ul>}
            </section>
            <label className={styles.check}><input type="checkbox" checked={trackInventory} onChange={(e) => setTrackInventory(e.target.checked)} /> Track stock for this product at the selected branch</label>
            <div className={styles.formActions}><button type="button" className={styles.secondary} onClick={() => setFormOpen(false)} disabled={saving}>Cancel</button><button className={styles.primary} type="submit" disabled={saving || !name.trim() || !sku.trim() || price === ""}>{saving ? "Saving product…" : "Save product"}</button></div>
          </form>
        </section>
      )}

      <section className={styles.catalogue}>
        <div className={styles.catalogueHeading}>
          <div><span className={styles.eyebrow}>ORGANIZATION CATALOGUE</span><h2>All products <span>{products.length}</span></h2></div>
          <input className={styles.search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, SKU or code…" aria-label="Search products" />
        </div>
        {loading ? <div className={styles.empty}>Loading catalogue records…</div> : filtered.length === 0 ? <div className={styles.empty}>{products.length ? "No products match your search." : "No products have been added yet. Add your first item to begin building the catalogue."}</div> : (
          <div className={styles.tableWrap}><table><thead><tr><th>Product</th><th>SKU / Identifiers</th><th>Unit</th><th>Unit price</th><th>Branch stock</th><th>Stock tracking</th></tr></thead><tbody>
            {filtered.map((product) => <tr key={product.id}>
              <td><strong>{product.name}</strong>{product.description && <small>{product.description}</small>}</td>
              <td><strong className={styles.sku}>{product.sku}</strong>{product.codes.length > 0 && <small>{product.codes.map((code) => `${code.type}: ${code.value}`).join(" · ")}</small>}</td>
              <td>{product.unitOfMeasure.replace(/_/g, " ")}<small>{product.quantityScale} decimal places</small></td>
              <td className={styles.price}>KES {Number(product.unitPrice).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              <td>{product.trackInventory ? Number(product.branchStock).toLocaleString("en-KE", { maximumFractionDigits: 3 }) : "Not tracked"}</td>
              <td><span className={product.trackInventory ? styles.tracked : styles.untracked}>{product.trackInventory ? "Tracked" : "Off"}</span></td>
            </tr>)}
          </tbody></table></div>
        )}
      </section>
      <p className={styles.footnote}>Product records are shared across the organization. Stock shown here is scoped to the selected branch. Product creation is permission-checked and audited by the server.</p>
    </main>
  );
}
