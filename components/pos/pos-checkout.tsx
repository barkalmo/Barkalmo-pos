"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./pos-checkout.module.css";

type Product = { id: string; name: string; sku: string; unitPrice: string; unitOfMeasure: string; quantityScale: number; trackInventory: boolean; branchStock: string; codes: { value: string; type: string }[] };
type CartLine = { product: Product; quantity: string };
type Receipt = { id: string; receiptNo: string; subtotal: string; taxTotal: string; grandTotal: string; createdAt: string; lines: { productId: string; name: string; sku: string; quantity: string; unitPrice: string; lineTotal: string }[]; payment: { method: string; amount: string; reference: string | null } };
type SaleHistory = { id: string; receiptNo: string; status: string; grandTotal: string; createdAt: string; lines: { product: { name: string; sku: string }; quantity: string }[]; payments: { method: string; amount: string }[] };

const METHODS = ["CASH", "MOBILE_MONEY", "CARD", "BANK_TRANSFER", "CREDIT"];
const money = (value: string | number) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PosCheckout({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<Product[]>([]);
  const [history, setHistory] = useState<SaleHistory[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [search, setSearch] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [paymentReference, setPaymentReference] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const [productResponse, salesResponse] = await Promise.all([
        fetch(`${base}/products`, { cache: "no-store" }),
        fetch(`${base}/sales`, { cache: "no-store" }),
      ]);
      const [productData, salesData] = await Promise.all([productResponse.json(), salesResponse.json()]);
      if (!productResponse.ok) throw new Error(productData.error || "Unable to load products");
      setProducts(productData.products || []);
      if (salesResponse.ok) setHistory(salesData.sales || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load point of sale");
    } finally { setLoading(false); }
  }, [base]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return products.filter((product) => product.status !== "ARCHIVED");
    return products.filter((product) => [product.name, product.sku, ...product.codes.map((code) => code.value)].some((value) => value.toLowerCase().includes(needle)));
  }, [products, search]);
  const total = cart.reduce((sum, line) => sum + Number(line.product.unitPrice) * Number(line.quantity || 0), 0);
  const cartCount = cart.reduce((sum, line) => sum + Number(line.quantity || 0), 0);

  function addProduct(product: Product) {
    setReceipt(null); setNotice(""); setError("");
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      if (existing) return current.map((line) => line.product.id === product.id ? { ...line, quantity: (Number(line.quantity) + 1).toFixed(product.quantityScale) } : line);
      return [...current, { product, quantity: product.quantityScale ? (1).toFixed(product.quantityScale) : "1" }];
    });
  }
  function updateQuantity(productId: string, quantity: string) {
    setCart((current) => current.map((line) => line.product.id === productId ? { ...line, quantity } : line));
  }
  function removeProduct(productId: string) { setCart((current) => current.filter((line) => line.product.id !== productId)); }

  async function checkout() {
    if (!cart.length || saving) return;
    setSaving(true); setError(""); setNotice("");
    const receiptNo = `POS-${Date.now()}-${crypto.randomUUID()}`;
    try {
      const response = await fetch(`${base}/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receiptNo, paymentMethod, paymentReference: paymentReference.trim(), lines: cart.map((line) => ({ productId: line.product.id, quantity: line.quantity })) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Checkout could not be completed");
      setReceipt(data.sale); setCart([]); setPaymentReference(""); setSearch("");
      setNotice("Sale completed and receipt created.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Checkout could not be completed");
    } finally { setSaving(false); }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><Link href="/" className={styles.back}>← Workspace overview</Link><p className={styles.eyebrow}>BRANCH POINT OF SALE</p><h1>Checkout</h1><p className={styles.subtitle}>Scan or search products, build a cart, record payment and issue a receipt.</p></div>
        <div className={styles.headerMeta}><span>Branch checkout</span><strong>{loading ? "Loading…" : `${products.length} catalogue items`}</strong></div>
      </header>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.success} role="status">{notice}</div>}

      {receipt && <section className={styles.receipt} id="sale-receipt">
        <div className={styles.receiptTop}><div><span className={styles.eyebrow}>SALE COMPLETED</span><h2>Receipt</h2><p>{receipt.receiptNo}</p></div><button type="button" className={styles.secondary} onClick={() => window.print()}>Print receipt</button></div>
        <p className={styles.receiptDate}>{new Date(receipt.createdAt).toLocaleString()}</p>
        <div className={styles.receiptLines}>{receipt.lines.map((line) => <div key={line.productId}><span>{line.name}<small>{line.quantity} × KES {money(line.unitPrice)}</small></span><strong>KES {money(line.lineTotal)}</strong></div>)}</div>
        <div className={styles.receiptTotal}><span>Total paid</span><strong>KES {money(receipt.grandTotal)}</strong></div>
        <p className={styles.receiptFoot}>{receipt.payment.method.replaceAll("_", " ")}{receipt.payment.reference ? ` · ${receipt.payment.reference}` : ""}</p>
        <button type="button" className={styles.secondary} onClick={() => setReceipt(null)}>Close receipt</button>
      </section>}

      <div className={styles.workspace}>
        <section className={styles.catalogue}>
          <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>PRODUCT LOOKUP</span><h2>Catalogue</h2></div><span className={styles.count}>{filtered.length} items</span></div>
          <input className={styles.search} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, SKU, barcode or PLU…" aria-label="Search products" />
          {loading ? <div className={styles.empty}>Loading catalogue…</div> : filtered.length === 0 ? <div className={styles.empty}>No matching products found.</div> : <div className={styles.productGrid}>{filtered.map((product) => {
            const inCart = cart.find((line) => line.product.id === product.id);
            const stock = Number(product.branchStock);
            return <button type="button" className={styles.product} key={product.id} onClick={() => addProduct(product)}>
              <span className={styles.productName}>{product.name}</span><span className={styles.productSku}>{product.sku}</span>
              <span className={styles.productBottom}><strong>KES {money(product.unitPrice)}</strong><small>{product.trackInventory ? `Stock: ${stock}` : "Non-stock item"}</small></span>
              {inCart && <span className={styles.inCart}>In cart · {inCart.quantity}</span>}
            </button>;
          })}</div>}
        </section>

        <aside className={styles.cartPanel}>
          <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>CURRENT TRANSACTION</span><h2>Cart <span className={styles.count}>{cart.length}</span></h2></div><button type="button" className={styles.clear} onClick={() => setCart([])} disabled={!cart.length || saving}>Clear</button></div>
          {cart.length === 0 ? <div className={styles.emptyCart}><span>＋</span><strong>Your cart is empty</strong><small>Select products from the catalogue to begin.</small></div> : <div className={styles.cartLines}>{cart.map((line) => <div className={styles.cartLine} key={line.product.id}>
            <div className={styles.cartProduct}><strong>{line.product.name}</strong><small>KES {money(line.product.unitPrice)} / {line.product.unitOfMeasure.toLowerCase().replaceAll("_", " ")}</small></div>
            <div className={styles.lineControls}><input aria-label={`Quantity for ${line.product.name}`} type="number" min="0.001" step={1 / (10 ** line.product.quantityScale)} value={line.quantity} onChange={(e) => updateQuantity(line.product.id, e.target.value)} /><strong>KES {money(Number(line.product.unitPrice) * Number(line.quantity || 0))}</strong><button type="button" onClick={() => removeProduct(line.product.id)} aria-label={`Remove ${line.product.name}`}>×</button></div>
          </div>)}</div>}
          <div className={styles.totals}><div><span>Items / quantity</span><strong>{cart.length} / {cartCount.toLocaleString("en-KE")}</strong></div><div><span>Subtotal</span><strong>KES {money(total)}</strong></div><div><span>Tax</span><strong>KES 0.00</strong></div><div className={styles.grand}><span>Total due</span><strong>KES {money(total)}</strong></div></div>
          <div className={styles.payment}>
            <label>Payment method<select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>{METHODS.map((method) => <option key={method} value={method}>{method.replaceAll("_", " ")}</option>)}</select></label>
            {paymentMethod !== "CASH" && <label>Payment reference (optional)<input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} maxLength={120} placeholder="Transaction or approval reference" /></label>}
            <button type="button" className={styles.checkout} disabled={!cart.length || total <= 0 || saving} onClick={checkout}>{saving ? "Processing sale…" : `Complete sale · KES ${money(total)}`}</button>
            <p>Prices are loaded from the organization catalogue. Inventory is checked and decremented on the server during checkout.</p>
          </div>
        </aside>
      </div>

      <section className={styles.history}>
        <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>TRANSACTION RECORDS</span><h2>Recent sales</h2></div><button type="button" className={styles.secondary} onClick={() => { setLoading(true); void load(); }} disabled={loading}>↻ Refresh</button></div>
        {history.length === 0 ? <div className={styles.empty}>No completed sales are recorded for this branch yet.</div> : <div className={styles.historyTable}><table><thead><tr><th>Receipt</th><th>Date</th><th>Items</th><th>Payment</th><th>Total</th><th>Status</th></tr></thead><tbody>{history.map((sale) => <tr key={sale.id}><td className={styles.mono}>{sale.receiptNo}</td><td>{new Date(sale.createdAt).toLocaleString()}</td><td>{sale.lines.reduce((sum, line) => sum + Number(line.quantity), 0).toLocaleString("en-KE")}</td><td>{sale.payments.map((payment) => payment.method.replaceAll("_", " ")).join(", ")}</td><td><strong>KES {money(sale.grandTotal)}</strong></td><td><span className={styles.status}>{sale.status}</span></td></tr>)}</tbody></table></div>}
      </section>
      <p className={styles.footnote}>Checkout uses server-calculated catalogue prices and a single payment per sale in this increment. Stock deductions, sale lines, payment and audit event are committed together or rolled back together. Discounts, configurable tax, split tender, refunds and offline synchronization remain future work.</p>
    </main>
  );
}
