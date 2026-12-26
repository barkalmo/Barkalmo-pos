"use client";

import { useEffect, useState } from "react";

type ProviderState = {
  mpesa: { businessShortCode: string; transactionType: string; environment: string; enabled: boolean; credentialsConfigured: boolean } | null;
  paystack: { publicKey: string; environment: string; enabled: boolean; credentialsConfigured: boolean } | null;
};

export function OrganizationPaymentSettings({ organizationSlug }: { organizationSlug: string }) {
  const endpoint = `/api/organizations/${encodeURIComponent(organizationSlug)}/admin/payment-settings`;
  const [providers, setProviders] = useState<ProviderState>({ mpesa: null, paystack: null });
  const [platformAvailability, setPlatformAvailability] = useState({ mpesa: true, paystack: true });
  const [mpesa, setMpesa] = useState({ businessShortCode: "", transactionType: "CustomerPayBillOnline", environment: "SANDBOX", consumerKey: "", consumerSecret: "", passkey: "" });
  const [paystack, setPaystack] = useState({ publicKey: "", secretKey: "", webhookSecret: "", environment: "TEST" });
  const [mpesaEnabled, setMpesaEnabled] = useState(false);
  const [paystackEnabled, setPaystackEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    void fetch(endpoint, { cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load payment settings.");
      if (!active) return;
      const next = data.providers as ProviderState;
      setProviders(next);
      setPlatformAvailability(data.platformAvailability || { mpesa: true, paystack: true });
      if (next.mpesa) {
        setMpesa(value => ({ ...value, businessShortCode: next.mpesa!.businessShortCode, transactionType: next.mpesa!.transactionType, environment: next.mpesa!.environment }));
        setMpesaEnabled(next.mpesa.enabled);
      }
      if (next.paystack) {
        setPaystack(value => ({ ...value, publicKey: next.paystack!.publicKey, environment: next.paystack!.environment }));
        setPaystackEnabled(next.paystack.enabled);
      }
    }).catch(caught => { if (active) setError(caught instanceof Error ? caught.message : "Unable to load payment settings."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [endpoint]);

  async function save(provider: "MPESA" | "PAYSTACK") {
    setSaving(provider); setError(""); setNotice("");
    try {
      const payload = provider === "MPESA"
        ? { provider, enabled: mpesaEnabled, ...mpesa }
        : { provider, enabled: paystackEnabled, ...paystack };
      const response = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Payment settings could not be saved.");
      if (provider === "MPESA") {
        setProviders(current => ({ ...current, mpesa: data.configuration }));
        setMpesa(value => ({ ...value, consumerKey: "", consumerSecret: "", passkey: "" }));
      } else {
        setProviders(current => ({ ...current, paystack: data.configuration }));
        setPaystack(value => ({ ...value, secretKey: "", webhookSecret: "" }));
      }
      setNotice(`${provider === "MPESA" ? "M-Pesa Daraja" : "Paystack"} settings saved. Credentials are encrypted and are not displayed again.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Payment settings could not be saved."); }
    finally { setSaving(""); }
  }

  async function testConnection(provider: "MPESA" | "PAYSTACK") {
    setSaving("TEST_" + provider); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Provider connection test failed.");
      setNotice(data.message || (provider === "MPESA" ? "Daraja" : "Paystack") + " connection succeeded. No payment was initiated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Provider connection test failed.");
    } finally { setSaving(""); }
  }

  if (loading) return <p className="org-admin-empty">Loading payment providers…</p>;
  return <div className="org-admin-settings">
    {error ? <p className="org-admin-feedback org-admin-feedback-error" role="alert">{error}</p> : null}
    {notice ? <p className="org-admin-feedback org-admin-feedback-success" role="status">{notice}</p> : null}
    <p>Each organisation owns its merchant credentials and chooses which configured providers to accept. Branches use only enabled methods. Leave secret fields blank to keep existing credentials.</p>
    <div className="org-admin-setting-field">
      <h3>M-Pesa Daraja</h3>
      <p>{!platformAvailability.mpesa ? "Disabled by the platform administrator." : providers.mpesa?.credentialsConfigured ? "Credentials are configured." : "No Daraja credentials configured yet."}</p>
      <label>Business shortcode<input value={mpesa.businessShortCode} onChange={e => setMpesa(v => ({ ...v, businessShortCode: e.target.value }))} maxLength={7} /></label>
      <label>Environment<select value={mpesa.environment} onChange={e => setMpesa(v => ({ ...v, environment: e.target.value }))}><option value="SANDBOX">Sandbox</option><option value="PRODUCTION">Production</option></select></label>
      <label>Transaction type<select value={mpesa.transactionType} onChange={e => setMpesa(v => ({ ...v, transactionType: e.target.value }))}><option value="CustomerPayBillOnline">PayBill</option><option value="CustomerBuyGoodsOnline">Buy Goods / Till</option></select></label>
      <label>Consumer key<input type="password" autoComplete="new-password" value={mpesa.consumerKey} onChange={e => setMpesa(v => ({ ...v, consumerKey: e.target.value }))} placeholder={providers.mpesa ? "Leave blank to retain saved key" : "Daraja consumer key"} /></label>
      <label>Consumer secret<input type="password" autoComplete="new-password" value={mpesa.consumerSecret} onChange={e => setMpesa(v => ({ ...v, consumerSecret: e.target.value }))} placeholder={providers.mpesa ? "Leave blank to retain saved secret" : "Daraja consumer secret"} /></label>
      <label>STK passkey<input type="password" autoComplete="new-password" value={mpesa.passkey} onChange={e => setMpesa(v => ({ ...v, passkey: e.target.value }))} placeholder={providers.mpesa ? "Leave blank to retain saved passkey" : "Daraja passkey"} /></label>
      <label><input type="checkbox" checked={mpesaEnabled} onChange={e => setMpesaEnabled(e.target.checked)} disabled={(!platformAvailability.mpesa && !mpesaEnabled) || (!providers.mpesa && !mpesa.consumerKey.trim())} /> Enable M-Pesa for this organisation</label>
      <button type="button" disabled={Boolean(saving)} onClick={() => void save("MPESA")}>{saving === "MPESA" ? "Saving…" : "Save M-Pesa settings"}</button>
      <button type="button" disabled={Boolean(saving) || !providers.mpesa?.credentialsConfigured} onClick={() => void testConnection("MPESA")}>{saving === "TEST_MPESA" ? "Testing…" : "Test Daraja connection"}</button>
    </div>
    <div className="org-admin-setting-field">
      <h3>Paystack</h3>
      <p>{!platformAvailability.paystack ? "Disabled by the platform administrator." : providers.paystack?.credentialsConfigured ? "Credentials are configured." : "No Paystack credentials configured yet."}</p>
      <label>Environment<select value={paystack.environment} onChange={e => setPaystack(v => ({ ...v, environment: e.target.value, publicKey: "", secretKey: "" }))}><option value="TEST">Test</option><option value="LIVE">Live</option></select></label>
      <label>Public key<input value={paystack.publicKey} onChange={e => setPaystack(v => ({ ...v, publicKey: e.target.value }))} autoComplete="off" /></label>
      <label>Secret key<input type="password" autoComplete="new-password" value={paystack.secretKey} onChange={e => setPaystack(v => ({ ...v, secretKey: e.target.value }))} placeholder={providers.paystack ? "Leave blank to retain saved secret" : "Paystack secret key"} /></label>\n      <label>Webhook signing secret<input type="password" autoComplete="new-password" value={paystack.webhookSecret} onChange={e => setPaystack(v => ({ ...v, webhookSecret: e.target.value }))} placeholder="Optional whsec_… signing secret" /></label>
      <label><input type="checkbox" checked={paystackEnabled} onChange={e => setPaystackEnabled(e.target.checked)} disabled={(!platformAvailability.paystack && !paystackEnabled) || (!providers.paystack && !paystack.secretKey.trim())} /> Enable Paystack for this organisation</label>
      <button type="button" disabled={Boolean(saving)} onClick={() => void save("PAYSTACK")}>{saving === "PAYSTACK" ? "Saving…" : "Save Paystack settings"}</button>
      <button type="button" disabled={Boolean(saving) || !providers.paystack?.credentialsConfigured} onClick={() => void testConnection("PAYSTACK")}>{saving === "TEST_PAYSTACK" ? "Testing…" : "Test Paystack connection"}</button>
    </div>
    <p className="org-admin-note">Connection tests authenticate the saved merchant credentials without initiating a charge. Live payments still require the organisation to configure its merchant credentials and register the correct provider webhook or callback URL.</p>
  </div>;
}
