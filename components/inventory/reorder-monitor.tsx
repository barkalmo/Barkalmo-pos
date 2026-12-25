"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Product = { id: string; name: string; sku: string; unitOfMeasure: string; quantity: string };
type Rule = { id: string; productId: string; product: { id: string; name: string; sku: string; unitOfMeasure: string }; minimumQuantity: string; targetQuantity: string; currentQuantity: string; isLow: boolean };

export function ReorderMonitor({ organizationSlug, branchId, products }: { organizationSlug: string; branchId: string; products: Product[] }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/inventory/reorder-rules`, [organizationSlug, branchId]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [productId, setProductId] = useState("");
  const [minimumQuantity, setMinimumQuantity] = useState("5");
  const [targetQuantity, setTargetQuantity] = useState("20");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load reorder rules");
      setRules(data.rules || []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load reorder rules"); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => {
    let active = true;
    fetch(endpoint, { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load reorder rules");
        if (active) setRules(data.rules || []);
      })
      .catch(caught => {
        if (active) setError(caught instanceof Error ? caught.message : "Unable to load reorder rules");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [endpoint]);

  const configured = new Set(rules.map(rule => rule.productId));
  const available = products.filter(product => !configured.has(product.id));
  const lowStock = rules.filter(rule => rule.isLow);
  const selected = products.find(product => product.id === productId);

  function editRule(rule: Rule) {
    setProductId(rule.productId);
    setMinimumQuantity(rule.minimumQuantity);
    setTargetQuantity(rule.targetQuantity);
    setError("");
    setNotice("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!productId) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, minimumQuantity, targetQuantity }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save reorder rule");
      setNotice("Reorder threshold saved for this branch.");
      setProductId(""); setMinimumQuantity("5"); setTargetQuantity("20");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to save reorder rule"); }
    finally { setSaving(false); }
  }

  return <section className="reorder-panel">
    <div className="reorder-heading"><div><span>STOCK PLANNING</span><h2>Reorder monitoring</h2><p>Set branch-specific minimum stock and replenishment targets.</p></div><strong className={lowStock.length ? "reorder-alert-count" : "reorder-ok-count"}>{loading ? "—" : lowStock.length} low</strong></div>
    {error && <p className="reorder-error" role="alert">{error}</p>}
    {notice && <p className="reorder-notice" role="status">{notice}</p>}
    <form className="reorder-form" onSubmit={save}>
      <label>Inventory product<select value={productId} onChange={event => setProductId(event.target.value)} required>
        <option value="">Choose a product…</option>
        {rules.map(rule => <option key={rule.productId} value={rule.productId}>{rule.product.name} · {rule.product.sku} (edit)</option>)}
        {available.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
      </select></label>
      <label>Minimum stock<input type="number" min="0" step="0.001" value={minimumQuantity} onChange={event => setMinimumQuantity(event.target.value)} required /></label>
      <label>Reorder target<input type="number" min="0.001" step="0.001" value={targetQuantity} onChange={event => setTargetQuantity(event.target.value)} required /></label>
      <button type="submit" disabled={saving || !productId}>{saving ? "Saving…" : "Save threshold"}</button>
    </form>
    {selected && <p className="reorder-unit">Selected unit: {selected.unitOfMeasure.toLowerCase().replace(/_/g, " ")} · Current balance: {selected.quantity}</p>}
    <div className="reorder-table-wrap"><table><thead><tr><th>Product</th><th>Available</th><th>Minimum</th><th>Target</th><th>Status</th><th></th></tr></thead><tbody>
      {loading ? <tr><td colSpan={6}>Loading reorder rules…</td></tr> : rules.length === 0 ? <tr><td colSpan={6}>No reorder thresholds configured yet.</td></tr> : rules.map(rule => <tr key={rule.id}><td><strong>{rule.product.name}</strong><small>{rule.product.sku}</small></td><td>{rule.currentQuantity}</td><td>{rule.minimumQuantity}</td><td>{rule.targetQuantity}</td><td><span className={rule.isLow ? "reorder-status-low" : "reorder-status-ok"}>{rule.isLow ? "Reorder needed" : "In range"}</span></td><td><button type="button" onClick={() => editRule(rule)}>Edit</button></td></tr>)}
    </tbody></table></div>
    {lowStock.length > 0 && <p className="reorder-footnote">Replenishment is required for {lowStock.length} configured {lowStock.length === 1 ? "product" : "products"} at or below the minimum threshold. This is an alert only; it does not create a purchase order automatically.</p>}
  </section>;
}
