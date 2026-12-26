"use client";

import { useEffect, useState } from "react";

type Provider = { provider: "MPESA" | "PAYSTACK"; enabled: boolean; updatedAt: string | null };

export function PlatformPaymentProviders() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    setError("");
    try {
      const response = await fetch("/api/platform/payment-providers", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load provider controls.");
      setProviders(data.providers);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load provider controls.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, []);

  async function update(provider: Provider["provider"], enabled: boolean) {
    setSaving(provider);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/platform/payment-providers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, enabled }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Provider availability could not be saved.");
      setProviders(current => current.map(item => item.provider === provider ? { ...item, enabled: data.enabled, updatedAt: data.updatedAt } : item));
      setNotice(`${provider === "MPESA" ? "M-Pesa Daraja" : "Paystack"} platform availability updated.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Provider availability could not be saved.");
    } finally {
      setSaving("");
    }
  }

  if (loading) return <p>Loading platform payment controls…</p>;

  return (
    <div className="platform-operations-stack">
      {error ? <p role="alert" className="platform-operations-warning">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      <p>These controls determine whether an organisation can enable each provider. Organisations still maintain their own merchant credentials and choose their enabled payment methods. Provider support covers POS checkout, online orders and supported organisation payment operations.</p>
      {providers.map(item => (
        <section className="platform-operations-panel" key={item.provider}>
          <div>
            <span className="platform-kicker">PAYMENT PROVIDER</span>
            <h2>{item.provider === "MPESA" ? "M-Pesa Daraja" : "Paystack"}</h2>
            <p>{item.enabled ? "Available for organisations to configure." : "Unavailable to organisations while disabled here."}</p>
            {item.updatedAt ? <small>Last changed: {new Date(item.updatedAt).toLocaleString()}</small> : null}
          </div>
          <label>
            <input
              type="checkbox"
              checked={item.enabled}
              disabled={Boolean(saving)}
              onChange={event => void update(item.provider, event.target.checked)}
            />
            {item.enabled ? "Enabled platform-wide" : "Disabled platform-wide"}
          </label>
        </section>
      ))}
      <p className="platform-boundary">Disabling a provider here prevents organisations from newly enabling it. Existing credentials remain stored and can be re-enabled later; no merchant secrets are displayed in platform settings.</p>
    </div>
  );
}
