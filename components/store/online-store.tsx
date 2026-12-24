"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import styles from "./online-store.module.css";

type Product = { id: string; name: string; sku: string; description: string | null; unitPrice: string; unitOfMeasure: string; quantityScale: number };
type Branch = { id: string; name: string; code: string };
type CartLine = { product: Product; quantity: string };
type StoreData = { store: { name: string; slug: string }; branches: Branch[]; products: Product[] };
const money = (value: number | string) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const unitLabel = (unit: string) => ({ EACH: "each", KILOGRAM: "kg", GRAM: "g", LITRE: "L", MILLILITRE: "ml", METRE: "m", CENTIMETRE: "cm", PACK: "pack", BOX: "box" }[unit] || unit.toLowerCase());

export function OnlineStore({ organizationSlug }: { organizationSlug: string }) {
  const [data, setData] = useState<StoreData | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [branchId, setBranchId] = useState("");
  const [search, setSearch] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [fulfillmentType, setFulfillmentType] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/store/${encodeURIComponent(organizationSlug)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "This store is unavailable.");
      setData(result);
      setBranchId(current => current || result.branches[0]?.id || "");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load this store."); }
    finally { setLoading(false); }
  }, [organizationSlug]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const products = useMemo(() => (data?.products || []).filter(product => {
    const term = search.trim().toLowerCase();
    return !term || product.name.toLowerCase().includes(term) || product.sku.toLowerCase().includes(term) || (product.description || "").toLowerCase().includes(term);
  }), [data, search]);
  const total = cart.reduce((sum, line) => sum + Number(line.product.unitPrice) * Number(line.quantity), 0);
  const itemCount = cart.reduce((sum, line) => sum + Number(line.quantity), 0);

  function add(product: Product) {
    setSuccess(""); setError("");
    setCart(current => {
      const found = current.find(line => line.product.id === product.id);
      if (found) return current.map(line => line.product.id === product.id ? { ...line, quantity: (Number(line.quantity) + 1).toFixed(product.quantityScale) } : line);
      return [...current, { product, quantity: product.quantityScale ? (1).toFixed(product.quantityScale) : "1" }];
    });
  }
  function changeQuantity(product: Product, value: string) {
    if (value === "" || /^\d{0,9}(?:\.\d{0,3})?$/.test(value)) {
      setCart(current => current.map(line => line.product.id === product.id ? { ...line, quantity: value } : line));
    }
  }
  function remove(productId: string) { setCart(current => current.filter(line => line.product.id !== productId)); }

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !cart.length) return;
    setSubmitting(true); setError(""); setSuccess("");
    try {
      const response = await fetch(`/api/store/${encodeURIComponent(organizationSlug)}/orders`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId, customerName, customerPhone, customerEmail, fulfillmentType, deliveryAddress, customerNote, items: cart.map(line => ({ productId: line.product.id, quantity: line.quantity })) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Your order could not be submitted.");
      setSuccess(`Order ${result.order.reference} received. ${result.message}`);
      setCart([]); setCustomerName(""); setCustomerPhone(""); setCustomerEmail(""); setDeliveryAddress(""); setCustomerNote("");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Your order could not be submitted."); }
    finally { setSubmitting(false); }
  }

  if (loading) return <main className={styles.loading}>Opening store…</main>;
  if (!data) return <main className={styles.loading}><h1>Store unavailable</h1><p>{error || "This organization has not opened its online store."}</p></main>;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <a className={styles.brand} href={`/store/${encodeURIComponent(organizationSlug)}`}><span className={styles.mark}>B</span><span><strong>{data.store.name}</strong><small>ONLINE STORE</small></span></a>
        <div className={styles.headerRight}><span>Secure order request</span><a href="#basket">Basket ({cart.length})</a></div>
      </header>
      <section className={styles.hero}>
        <div><span className={styles.kicker}>SHOP DIRECT</span><h1>Good finds.<br/><em>Easy ordering.</em></h1><p>Browse the catalogue, choose your items and send an order directly to {data.store.name}.</p></div>
        <div className={styles.heroArt}><span>SHOP</span><strong>LOCAL</strong><i>✳</i></div>
      </section>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {success && <div className={styles.success} role="status">{success}</div>}
      <div className={styles.content}>
        <section className={styles.catalogue}>
          <div className={styles.catalogueHead}><div><span className={styles.kicker}>THE CATALOGUE</span><h2>Find your favourites</h2><p>{data.products.length} products listed</p></div><input aria-label="Search products" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name or SKU…" /></div>
          {products.length === 0 ? <div className={styles.empty}>No products match that search.</div> :
            <div className={styles.products}>{products.map(product => <article className={styles.product} key={product.id}>
              <div className={styles.productArt}><span>{product.name.slice(0,1).toUpperCase()}</span><small>{product.sku}</small></div>
              <div className={styles.productInfo}><h3>{product.name}</h3><p>{product.description || `Sold per ${unitLabel(product.unitOfMeasure)}`}</p><div className={styles.productBottom}><strong>KES {money(product.unitPrice)}</strong><button type="button" onClick={() => add(product)}>Add to basket <span>+</span></button></div></div>
            </article>)}</div>}
        </section>
        <aside className={styles.basket} id="basket">
          <div className={styles.basketHead}><div><span className={styles.kicker}>YOUR SELECTION</span><h2>Basket <small>{itemCount || 0} units</small></h2></div><span className={styles.basketIcon}>↗</span></div>
          {cart.length === 0 ? <div className={styles.emptyBasket}><span>＋</span><strong>Your basket is empty</strong><p>Add products from the catalogue to start an order.</p></div> :
            <div className={styles.cartLines}>{cart.map(line => <div className={styles.cartLine} key={line.product.id}><div><strong>{line.product.name}</strong><small>KES {money(line.product.unitPrice)} / {unitLabel(line.product.unitOfMeasure)}</small><button type="button" onClick={() => remove(line.product.id)}>Remove</button></div><div className={styles.quantity}><input aria-label={`Quantity for ${line.product.name}`} inputMode="decimal" value={line.quantity} onChange={event => changeQuantity(line.product, event.target.value)} /><b>KES {money(Number(line.quantity || 0) * Number(line.product.unitPrice))}</b></div></div>)}</div>}
          <div className={styles.total}><span>Order subtotal</span><strong>KES {money(total)}</strong></div>
          <form className={styles.orderForm} onSubmit={placeOrder}>
            <h3>Contact & fulfilment</h3>
            <label>Full name<input value={customerName} onChange={e => setCustomerName(e.target.value)} required minLength={2} maxLength={120} placeholder="Your name"/></label>
            <label>Phone number<input value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} required minLength={7} maxLength={30} placeholder="e.g. 07xx xxx xxx"/></label>
            <label>Email (optional)<input type="email" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} maxLength={254} placeholder="you@example.com"/></label>
            <label>Collect from<select value={branchId} onChange={e => setBranchId(e.target.value)} required>{data.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
            <div className={styles.fulfilment}><label><input type="radio" checked={fulfillmentType === "PICKUP"} onChange={() => setFulfillmentType("PICKUP")}/> Pickup</label><label><input type="radio" checked={fulfillmentType === "DELIVERY"} onChange={() => setFulfillmentType("DELIVERY")}/> Delivery</label></div>
            {fulfillmentType === "DELIVERY" && <label>Delivery address<input value={deliveryAddress} onChange={e => setDeliveryAddress(e.target.value)} required maxLength={500} placeholder="Estate, street, town"/></label>}
            <label>Order note (optional)<textarea value={customerNote} onChange={e => setCustomerNote(e.target.value)} rows={2} maxLength={1000} placeholder="Anything the store should know?"/></label>
            <button className={styles.submit} type="submit" disabled={submitting || cart.length === 0 || total <= 0}>{submitting ? "Sending order…" : `Place order · KES ${money(total)}`}</button>
            <p className={styles.disclaimer}>No payment is taken online. The store will contact you to confirm stock, any delivery charge and the final fulfilment details. Prices shown are catalogue prices.</p>
          </form>
        </aside>
      </div>
      <footer className={styles.footer}><span>Powered by <b>Barkalmo Cloud POS</b></span><span>Orders are confirmed by the store.</span></footer>
    </main>
  );
}
