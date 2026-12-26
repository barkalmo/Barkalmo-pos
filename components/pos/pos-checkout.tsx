"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import styles from "./pos-checkout.module.css";
import { findProductForScan } from "@/lib/domain/barcode-scanner";
import { createOfflineOperation, type OfflineScope, type OfflineStorageMode } from "@/lib/offline/identity";
import { enqueueOfflineOperation, readOfflineSnapshot, saveOfflineSnapshot } from "@/lib/offline/indexeddb-store";
import { startOfflineSync } from "@/lib/offline/cloud-sync";

type Product = { id: string; name: string; sku: string; unitPrice: string; unitOfMeasure: string; quantityScale: number; trackInventory: boolean; branchStock: string; codes: { value: string; type: string }[] };
type CartLine = { product: Product; quantity: string };
type Customer = { id: string; customerCode: string; displayName: string; email: string | null; phone: string | null; pointsBalance: number };
type LoyaltyProgram = { enabled: boolean; earnPointsPerCurrency: string; redemptionValuePerPoint: string; minimumRedemptionPoints: number };
type Receipt = { id: string; receiptNo: string; subtotal: string; taxTotal: string; grandTotal: string; loyaltyDiscount: string; loyaltyPointsRedeemed: number; promotionDiscount: string; promotion: { name: string; code: string | null; discount: string } | null; customer: { customerCode: string; displayName: string } | null; loyalty: { pointsRedeemed: number; discount: string; pointsEarned: number }; createdAt: string; lines: { productId: string; name: string; sku: string; quantity: string; unitPrice: string; lineTotal: string }[]; payment: { method: string; amount: string; reference: string | null } };
type PosLoadData = { sales?: SaleHistory[]; customers?: Customer[]; program?: LoyaltyProgram; payments?: ReconciliationItem[] };
type ReconciliationItem = { reference: string; amount: string; currencyCode: string; resultDescription: string | null; sale: { id: string; receiptNo: string; status: string; grandTotal: string; createdAt: string } };
type SaleHistory = { id: string; receiptNo: string; status: string; grandTotal: string; loyaltyDiscount?: string; loyaltyPointsRedeemed?: number; promotionDiscount?: string; customer?: { displayName: string; customerCode: string } | null; createdAt: string; lines: { product: { name: string; sku: string }; quantity: string }[]; payments: { method: string; amount: string }[] };

const METHODS = ["CASH", "MOBILE_MONEY", "CARD", "BANK_TRANSFER", "PAYSTACK"];
const money = (value: string | number) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PosCheckout({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loyaltyProgram, setLoyaltyProgram] = useState<LoyaltyProgram>({ enabled: false, earnPointsPerCurrency: "1", redemptionValuePerPoint: "0.01", minimumRedemptionPoints: 100 });
  const [customerId, setCustomerId] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("0");
  const [promotionCode, setPromotionCode] = useState("");
  const [history, setHistory] = useState<SaleHistory[]>([]);
  const [reconciliationItems, setReconciliationItems] = useState<ReconciliationItem[]>([]);
  const [reconciling, setReconciling] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [search, setSearch] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [paymentReference, setPaymentReference] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [offlineScope, setOfflineScope] = useState<OfflineScope | null>(null);
  const [offlineEnabled, setOfflineEnabled] = useState(false);
  const [offlineMode, setOfflineMode] = useState<OfflineStorageMode>("DEVICE");
  const [branchServerUrl, setBranchServerUrl] = useState<string | undefined>();
  const [isOnline, setIsOnline] = useState(true);
  const [syncMessage, setSyncMessage] = useState("");
  const [offlineOperationId, setOfflineOperationId] = useState("");
  const offlineDraftLoaded = useRef(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const productResponse = await fetch(`${base}/products`, { cache: "no-store" });
      if (!productResponse.ok) {
        const productData = await productResponse.json().catch(() => ({}));
        throw new Error(productData.error || "Unable to load products");
      }
      const productData = await productResponse.json();
      const catalog = (productData.products || []) as Product[];
      setProducts(catalog);
      if (offlineScope) void saveOfflineSnapshot(offlineScope, "products", catalog).catch(() => {});
      const [salesResponse, customerResponse, programResponse, reconciliationResponse] = await Promise.all([
        fetch(`${base}/sales`, { cache: "no-store" }).catch(() => null),
        fetch(`${base}/customers`, { cache: "no-store" }).catch(() => null),
        fetch(`${base}/loyalty-program`, { cache: "no-store" }).catch(() => null),
        fetch(`${base}/sales/paystack/reconcile`, { cache: "no-store" }).catch(() => null),
      ]);
      const [salesData, customerData, programData, reconciliationData] = await Promise.all<PosLoadData>([
        salesResponse?.json().catch(() => ({})) ?? {},
        customerResponse?.json().catch(() => ({})) ?? {},
        programResponse?.json().catch(() => ({})) ?? {},
        reconciliationResponse?.json().catch(() => ({})) ?? {},
      ]);
      if (salesResponse?.ok) setHistory(salesData.sales || []);
      if (customerResponse?.ok) setCustomers(customerData.customers || []);
      if (programResponse?.ok && programData.program) setLoyaltyProgram(programData.program);
      if (reconciliationResponse?.ok) setReconciliationItems(reconciliationData.payments || []);
    } catch (caught) {
      if (offlineScope) {
        try {
          const cached = await readOfflineSnapshot<Product[]>(offlineScope, "products");
          if (cached?.length) {
            setProducts(cached);
            setLoyaltyProgram({ enabled: false, earnPointsPerCurrency: "1", redemptionValuePerPoint: "0.01", minimumRedemptionPoints: 100 });
            setNotice("Offline catalogue loaded from this terminal. Prices and stock will be revalidated when synchronised.");
            return;
          }
        } catch { /* Fall through to the standard load error. */ }
      }
      setError(caught instanceof Error ? caught.message : "Unable to load point of sale");
    } finally { setLoading(false); }
  }, [base, offlineScope]);

  useEffect(() => {
    let active = true;
    const bootstrapKey = `barkalmo-offline-bootstrap:${organizationSlug}:${branchId}`;
    const deviceKey = (orgId: string, branch: string) => `barkalmo-offline-device:${orgId}:${branch}`;
    const apply = (value: { scope: { organizationId: string; branchId: string }; configuration: { enabled: boolean; storageMode: OfflineStorageMode; branchServerUrl?: string | null } }) => {
      const deviceId = localStorage.getItem(deviceKey(value.scope.organizationId, value.scope.branchId));
      if (!deviceId) return;
      setOfflineScope({ ...value.scope, deviceId });
      setOfflineEnabled(Boolean(value.configuration.enabled));
      setOfflineMode(value.configuration.storageMode);
      setBranchServerUrl(value.configuration.branchServerUrl ?? undefined);
    };
    const bootstrap = async () => {
      try {
        const response = await fetch(`${base}/offline-bootstrap`, { cache: "no-store" });
        if (!response.ok) throw new Error("Offline settings unavailable.");
        const value = await response.json();
        if (!active) return;
        localStorage.setItem(bootstrapKey, JSON.stringify(value));
        apply(value);
      } catch {
        try {
          const cached = localStorage.getItem(bootstrapKey);
          if (active && cached) apply(JSON.parse(cached));
        } catch { /* Offline setup has not been provisioned on this terminal. */ }
      }
    };
    void bootstrap();
    return () => { active = false; };
  }, [base, organizationSlug, branchId]);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  useEffect(() => {
    if (!offlineEnabled || !offlineScope) return;
    const stop = startOfflineSync(offlineScope, {
      mode: offlineMode,
      lanServerUrl: branchServerUrl,
      onResult: result => {
        if ("error" in result) setSyncMessage(result.error);
        else if (result.accepted > 0) setSyncMessage(`${result.accepted} offline record(s) uploaded to the secure inbox. They remain pending business validation; no sale or receipt is completed yet.`);
      },
    });
    return stop;
  }, [offlineEnabled, offlineScope, offlineMode, branchServerUrl]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  useEffect(() => {
    const operationId = new URLSearchParams(window.location.search).get("offlineOperationId") || "";
    if (!operationId || loading || products.length === 0 || offlineDraftLoaded.current) return;
    offlineDraftLoaded.current = true;
    let active = true;
    void (async () => {
      const response = await fetch(`${base}/offline-operations/${encodeURIComponent(operationId)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load this offline cash draft.");
      const lines = data.operation?.payload?.lines;
      if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100) throw new Error("The offline draft has an invalid cart.");
      const restored: CartLine[] = lines.map((item: unknown) => {
        if (!item || typeof item !== "object") throw new Error("The offline draft contains an invalid line.");
        const line = item as Record<string, unknown>;
        if (typeof line.productId !== "string" || typeof line.quantity !== "string" || !/^\\d{1,12}(?:\\.\\d{1,3})?$/.test(line.quantity)) throw new Error("The offline draft contains an invalid product quantity.");
        const product = products.find(candidate => candidate.id === line.productId);
        if (!product) throw new Error("A product from this offline draft is no longer in the current branch catalogue.");
        return { product, quantity: line.quantity };
      });
      if (!active) return;
      setCart(restored);
      setPaymentMethod("CASH");
      setOfflineOperationId(operationId);
      setNotice("Offline cash draft loaded. Review the cart and complete checkout online. Current server prices, cashier shift and stock will be revalidated before the sale is posted.");
      const url = new URL(window.location.href);
      url.searchParams.delete("offlineOperationId");
      window.history.replaceState({}, "", url.toString());
    })().catch(caught => {
      if (active) setError(caught instanceof Error ? caught.message : "Unable to load the offline cash draft.");
      offlineDraftLoaded.current = false;
    });
    return () => { active = false; };
  }, [base, loading, products]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("reference") || "";
    if (params.get("payment") !== "processing" || !reference) return;

    let attempts = 0;
    let checking = false;
    let finished = false;
    const noticeTimer = window.setTimeout(() => setNotice("Paystack has returned you to checkout. Waiting for verified payment confirmation…"), 0);

    const clearReturnQuery = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("payment");
      url.searchParams.delete("reference");
      window.history.replaceState({}, "", url.toString());
    };

    const timer = window.setInterval(async () => {
      if (checking || finished) return;
      checking = true;
      attempts += 1;
      try {
        const response = await fetch(`${base}/sales/paystack?reference=${encodeURIComponent(reference)}`, { cache: "no-store" });
        const data = await response.json();
        if (response.ok && data.status === "SUCCESS" && data.sale?.status === "COMPLETED") {
          finished = true;
          window.clearInterval(timer);
          await load();
          setNotice(`Paystack payment confirmed. Receipt ${data.sale.receiptNo} is in recent sales.`);
          clearReturnQuery();
        } else if (response.ok && data.status === "FAILED") {
          finished = true;
          window.clearInterval(timer);
          await load();
          setError("Paystack did not complete this payment. The pending sale was closed.");
          clearReturnQuery();
        } else if (response.ok && data.status === "DUPLICATE") {
          finished = true;
          window.clearInterval(timer);
          await load();
          setError("Paystack confirms a payment, but the sale needs staff reconciliation before fulfilment. Keep reference " + reference + " for support.");
          clearReturnQuery();
        } else if (attempts >= 40) {
          finished = true;
          window.clearInterval(timer);
          setNotice("Payment confirmation is still pending. Refresh recent sales later; the sale will only complete after server verification.");
          clearReturnQuery();
        }
      } catch {
        if (attempts >= 40) {
          finished = true;
          window.clearInterval(timer);
          setNotice("Payment confirmation is still pending. Refresh recent sales later.");
          clearReturnQuery();
        }
      } finally {
        checking = false;
      }
    }, 3000);

    return () => { window.clearTimeout(noticeTimer); window.clearInterval(timer); };
  }, [base, load]);


  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return products;
    return products.filter((product) => [product.name, product.sku, ...product.codes.map((code) => code.value)].some((value) => value.toLowerCase().includes(needle)));
  }, [products, search]);
  const total = cart.reduce((sum, line) => sum + Number(line.product.unitPrice) * Number(line.quantity || 0), 0);
  const cartCount = cart.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const selectedCustomer = customers.find((customer) => customer.id === customerId) || null;
  const requestedPoints = Number(redeemPoints) || 0;
  const estimatedDiscount = selectedCustomer && loyaltyProgram.enabled && requestedPoints > 0
    ? Math.min(total, requestedPoints * Number(loyaltyProgram.redemptionValuePerPoint)) : 0;
  const estimatedDue = Math.max(0, total - estimatedDiscount);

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

  async function saveOfflineCashDraft() {
    if (!offlineEnabled || !offlineScope) throw new Error("This terminal has not been paired for offline checkout.");
    if (paymentMethod !== "CASH") throw new Error("Only cash can be recorded offline. M-Pesa, Paystack, cards and bank transfers require verified online provider confirmation.");
    if (customerId || promotionCode.trim() || requestedPoints > 0) throw new Error("Customer, promotion and loyalty adjustments require online validation. Clear them before saving a basic offline cash draft.");
    const operation = createOfflineOperation(offlineScope, "SALE_DRAFT", {
      receiptNo: `OFFLINE-${crypto.randomUUID()}`,
      lines: cart.map(line => ({ productId: line.product.id, quantity: line.quantity, displayedUnitPrice: line.product.unitPrice })),
      paymentMethod: "CASH",
      status: "PENDING_VALIDATION",
    });
    await enqueueOfflineOperation(offlineScope, operation);
    setCart([]); setPaymentReference(""); setSearch("");
    setNotice("Offline cash draft saved securely on this terminal. This is not a completed sale or receipt; it will be uploaded for server validation when connectivity returns.");
  }

  async function checkout() {
    if (!cart.length || saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      if (!navigator.onLine) {
        if (offlineOperationId) throw new Error("Reconnect to the internet to reconcile this uploaded offline draft. Do not save it as a second offline operation.");
        await saveOfflineCashDraft();
        return;
      }
      if (offlineOperationId && paymentMethod !== "CASH") throw new Error("An offline cash draft must be reconciled as a cash sale.");
      if (paymentMethod === "PAYSTACK") {
                const response = await fetch(`${base}/sales/paystack`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: customerEmail.trim() || selectedCustomer?.email || "", customerId: customerId || null, promotionCode: promotionCode.trim(), redeemPoints: requestedPoints, lines: cart.map((line) => ({ productId: line.product.id, quantity: line.quantity })) }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Paystack checkout could not be started.");
        if (typeof data.authorizationUrl !== "string" || !data.authorizationUrl.startsWith("https://checkout.paystack.com/")) throw new Error("Paystack returned an invalid checkout address.");
        setNotice("Opening secure Paystack checkout…");
        window.location.assign(data.authorizationUrl);
        return;
      }
      let response: Response;
      try {
        response = await fetch(`${base}/sales`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentMethod, paymentReference: paymentReference.trim(), customerId: customerId || null, redeemPoints: requestedPoints, promotionCode: promotionCode.trim(), offlineOperationId: offlineOperationId || null, lines: cart.map((line) => ({ productId: line.product.id, quantity: line.quantity })) }),
        });
      } catch (networkError) {
        if (networkError instanceof TypeError) {
          throw new Error("The connection was interrupted while confirming checkout. Check recent sales before retrying; the server may already have accepted the payment.");
        }
        throw networkError;
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Checkout could not be completed");
      setReceipt(data.sale); setCart([]); setPaymentReference(""); setSearch(""); setRedeemPoints("0"); setPromotionCode(""); setOfflineOperationId("");
      setNotice("Sale completed and receipt created.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Checkout could not be completed");
    } finally { setSaving(false); }
  }

  async function reconcilePaidSale(reference: string) {
    if (reconciling) return;
    setReconciling(reference); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/sales/paystack/reconcile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Sale still requires reconciliation.");
      setNotice("Verified payment reconciled. The sale is now completed and stock/accounting records are posted.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sale still requires reconciliation.");
      await load();
    } finally { setReconciling(""); }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><div className={styles.headerLinks}><Link href="/" className={styles.back}>← Workspace overview</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/promotions`} className={styles.back}>Manage promotions →</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/sales`} className={styles.back}>Sales history →</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/online-orders`} className={styles.back}>Online orders →</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/cashout`} className={styles.back}>Cashout →</Link></div><p className={styles.eyebrow}>BRANCH POINT OF SALE</p><h1>Checkout</h1><p className={styles.subtitle}>Scan or search products, build a cart, record payment and issue a receipt.</p><p role="status">{isOnline ? "Online" : "Offline"}{offlineEnabled ? ` · Offline mode: ${offlineMode}` : " · Offline checkout not configured"}{syncMessage ? ` · ${syncMessage}` : ""}</p></div>
        <div className={styles.headerMeta}><span>Branch checkout</span><strong>{loading ? "Loading…" : `${products.length} catalogue items`}</strong></div>
      </header>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.success} role="status">{notice}</div>}
      {reconciliationItems.length > 0 && <section className={styles.receipt} aria-labelledby="paystack-reconciliation-title">
        <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>PAYMENT VERIFIED</span><h2 id="paystack-reconciliation-title">Sales awaiting stock reconciliation</h2></div><span className={styles.count}>{reconciliationItems.length}</span></div>
        <p>These payments were confirmed by Paystack, but stock or traceable-lot availability changed before fulfilment. Reconcile stock through the normal receiving or inventory workflow, then retry below. The provider is checked again before the sale is completed.</p>
        {reconciliationItems.map(item => <div key={item.reference} className={styles.receiptTotal}>
          <span><strong>{item.sale.receiptNo}</strong><small>{item.reference} · {item.resultDescription || "Stock reconciliation required"}</small></span>
          <span><strong>{item.currencyCode} {money(item.amount)}</strong><button type="button" className={styles.secondary} disabled={Boolean(reconciling)} onClick={() => void reconcilePaidSale(item.reference)}>{reconciling === item.reference ? "Checking…" : "Retry reconciliation"}</button></span>
        </div>)}
      </section>}

      {receipt && <section className={styles.receipt} id="sale-receipt">
        <div className={styles.receiptTop}><div><span className={styles.eyebrow}>SALE COMPLETED</span><h2>Receipt</h2><p>{receipt.receiptNo}</p></div><button type="button" className={styles.secondary} onClick={() => window.print()}>Print receipt</button></div>
        <p className={styles.receiptDate}>{new Date(receipt.createdAt).toLocaleString()} {receipt.customer ? `· ${receipt.customer.displayName} (${receipt.customer.customerCode})` : "· Walk-in customer"}</p>
        <div className={styles.receiptLines}>{receipt.lines.map((line) => <div key={line.productId}><span>{line.name}<small>{line.quantity} × KES {money(line.unitPrice)}</small></span><strong>KES {money(line.lineTotal)}</strong></div>)}</div>
        <div className={styles.receiptTotal}><span>Subtotal</span><strong>KES {money(receipt.subtotal)}</strong></div>
        {receipt.promotion && <div className={styles.receiptTotal}><span>Promotion · {receipt.promotion.code}</span><strong>− KES {money(receipt.promotionDiscount)}</strong></div>}
        {receipt.loyaltyPointsRedeemed > 0 && <div className={styles.receiptTotal}><span>Loyalty discount · {receipt.loyaltyPointsRedeemed} pts</span><strong>− KES {money(receipt.loyaltyDiscount)}</strong></div>}
        <div className={styles.receiptTotal}><span>Total paid</span><strong>KES {money(receipt.grandTotal)}</strong></div>
        {receipt.loyalty?.pointsEarned > 0 && <p className={styles.receiptFoot}>Loyalty points earned: +{receipt.loyalty.pointsEarned}</p>}
        <p className={styles.receiptFoot}>{receipt.payment.method.replace(/_/g, " ")}{receipt.payment.reference ? ` · ${receipt.payment.reference}` : ""}</p>
        <button type="button" className={styles.secondary} onClick={() => setReceipt(null)}>Close receipt</button>
      </section>}

      <div className={styles.workspace}>
        <section className={styles.catalogue}>
          <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>PRODUCT LOOKUP</span><h2>Catalogue</h2></div><span className={styles.count}>{filtered.length} items</span></div>
          <input className={styles.search} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(event) => { if (event.key !== "Enter" || !search.trim()) return; event.preventDefault(); const match = findProductForScan(products, search); if (match) { addProduct(match); setSearch(""); } else { setError("No exact SKU, barcode or PLU match was found for that scan."); } }} autoComplete="off" placeholder="Search or scan barcode / SKU / PLU, then press Enter…" aria-label="Search products or scan a barcode" />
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
            <div className={styles.cartProduct}><strong>{line.product.name}</strong><small>KES {money(line.product.unitPrice)} / {line.product.unitOfMeasure.toLowerCase().replace(/_/g, " ")}</small></div>
            <div className={styles.lineControls}><input aria-label={`Quantity for ${line.product.name}`} type="number" min="0.001" step={1 / (10 ** line.product.quantityScale)} value={line.quantity} onChange={(e) => updateQuantity(line.product.id, e.target.value)} /><strong>KES {money(Number(line.product.unitPrice) * Number(line.quantity || 0))}</strong><button type="button" onClick={() => removeProduct(line.product.id)} aria-label={`Remove ${line.product.name}`}>×</button></div>
          </div>)}</div>}
          <div className={styles.payment}>
            <label>Customer (optional)<select value={customerId} onChange={(e) => { const nextId = e.target.value; setCustomerId(nextId); setCustomerEmail(customers.find((customer) => customer.id === nextId)?.email || ""); setRedeemPoints("0"); }}><option value="">Walk-in customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.displayName} · {customer.customerCode} · {customer.pointsBalance} pts</option>)}</select></label>
            {selectedCustomer && <p>{selectedCustomer.pointsBalance.toLocaleString()} loyalty points available for {selectedCustomer.displayName}.</p>}
            {paymentMethod === "PAYSTACK" && <p>Promotions and loyalty redemptions are reserved securely while payment is pending. If payment fails, reserved loyalty points are restored. The sale completes only after provider verification.</p>}
            {paymentMethod === "PAYSTACK" && <label>Customer email for Paystack<input type="email" value={customerEmail || selectedCustomer?.email || ""} onChange={(e) => setCustomerEmail(e.target.value)} maxLength={254} placeholder="customer@example.com" autoComplete="email" required /></label>}
            <label>Promotion code (optional)<input value={promotionCode} onChange={(e) => setPromotionCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} maxLength={40} placeholder="Enter offer code" /></label>
            {selectedCustomer && loyaltyProgram.enabled && <label>Redeem points (minimum {loyaltyProgram.minimumRedemptionPoints})<input type="number" min="0" max={selectedCustomer.pointsBalance} step="1" value={redeemPoints} onChange={(e) => setRedeemPoints(e.target.value)} /><small>Estimated discount: KES {money(estimatedDiscount)}. Final eligibility is checked securely during checkout.</small></label>}
          </div>
          <div className={styles.totals}><div><span>Items / quantity</span><strong>{cart.length} / {cartCount.toLocaleString("en-KE")}</strong></div><div><span>Subtotal</span><strong>KES {money(total)}</strong></div>{promotionCode && <div><span>Promotion</span><strong>Validated at checkout</strong></div>}{estimatedDiscount > 0 && <div><span>Loyalty discount</span><strong>− KES {money(estimatedDiscount)}</strong></div>}<div><span>Tax</span><strong>KES 0.00</strong></div><div className={styles.grand}><span>Total due</span><strong>KES {money(estimatedDue)}</strong></div></div>
          <div className={styles.payment}>
            <label>Payment method<select value={paymentMethod} onChange={(e) => { const nextMethod = e.target.value; setPaymentMethod(nextMethod);  }}>{METHODS.map((method) => <option key={method} value={method}>{method.replace(/_/g, " ")}</option>)}</select></label>
            {paymentMethod !== "CASH" && paymentMethod !== "PAYSTACK" && <label>Payment reference (optional)<input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} maxLength={120} placeholder="Transaction or approval reference" /></label>}
            <button type="button" className={styles.checkout} disabled={!cart.length || estimatedDue <= 0 || saving} onClick={checkout}>{saving ? "Processing…" : paymentMethod === "PAYSTACK" ? `Continue to Paystack · KES ${money(estimatedDue)}` : promotionCode ? "Complete sale · apply promotion" : `Complete sale · KES ${money(estimatedDue)}`}</button>
            <p>Prices are loaded from the organisation catalogue. For Paystack, the sale remains pending and stock is only committed after the verified payment webhook.</p>
          </div>
        </aside>
      </div>

      <section className={styles.history}>
        <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>TRANSACTION RECORDS</span><h2>Recent sales</h2></div><button type="button" className={styles.secondary} onClick={() => { setLoading(true); void load(); }} disabled={loading}>↻ Refresh</button></div>
        {history.length === 0 ? <div className={styles.empty}>No completed sales are recorded for this branch yet.</div> : <div className={styles.historyTable}><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Items</th><th>Payment</th><th>Loyalty</th><th>Total</th><th>Status</th></tr></thead><tbody>{history.map((sale) => <tr key={sale.id}><td className={styles.mono}>{sale.receiptNo}</td><td>{new Date(sale.createdAt).toLocaleString()}</td><td>{sale.customer?.displayName || "Walk-in"}</td><td>{sale.lines.reduce((sum, line) => sum + Number(line.quantity), 0).toLocaleString("en-KE")}</td><td>{sale.payments.map((payment) => payment.method.replace(/_/g, " ")).join(", ")}</td><td>{[sale.promotionDiscount && Number(sale.promotionDiscount) > 0 ? `Promo −KES ${money(sale.promotionDiscount)}` : "", sale.loyaltyPointsRedeemed ? `${sale.loyaltyPointsRedeemed} loyalty pts` : ""].filter(Boolean).join(" · ") || "—"}</td><td><strong>KES {money(sale.grandTotal)}</strong></td><td><span className={styles.status}>{sale.status}</span></td></tr>)}</tbody></table></div>}
      </section>
      <p className={styles.footnote}>Checkout uses server-calculated catalogue prices. Customer selection is optional; when loyalty is enabled, redemption, points accrual, payment, stock deductions, sale lines and audit event commit together or roll back together. Other discounts beyond the applied coupon and loyalty rules, configurable tax, split tender, refunds and offline synchronization remain future work.</p>
    </main>
  );
}
