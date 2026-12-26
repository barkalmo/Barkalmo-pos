"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import styles from "./platform-billing.module.css";

type Plan = { id: string; code: string; name: string; monthlyPrice: string; annualPrice: string; currencyCode: string; invoiceDueDays: number; active: boolean };
type Organization = { id: string; name: string; slug: string };
type Payment = { id: string; amount: string; method: string; reference: string; createdAt: string };
type Invoice = { id: string; invoiceNumber: string; amount: string; currencyCode: string; status: string; dueAt: string; periodStart: string; periodEnd: string; payments: Payment[] };
type Subscription = { id: string; status: string; billingCycle: string; currentPeriodStart: string; currentPeriodEnd: string; organization: Organization; plan: Plan; invoices: Invoice[] };

const money = (value: string, currency: string) => `${currency} ${Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (value: string) => value.slice(0, 10);

export function PlatformBilling() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [planForm, setPlanForm] = useState({ code: "", name: "", monthlyPrice: "", annualPrice: "", currencyCode: "KES", invoiceDueDays: "7", description: "" });
  const [assignForm, setAssignForm] = useState({ organizationId: "", planId: "", billingCycle: "MONTHLY", trialEndsAt: "" });
  const [invoiceForm, setInvoiceForm] = useState({ subscriptionId: "", periodStart: "", periodEnd: "", dueAt: "" });
  const [paymentForm, setPaymentForm] = useState({ invoiceId: "", amount: "", method: "MOBILE_MONEY", reference: "", note: "" });

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/platform/billing", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load billing records.");
      setPlans(result.plans || []);
      setOrganizations(result.organizations || []);
      setSubscriptions(result.subscriptions || []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load billing records."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const invoices = useMemo(() => subscriptions.flatMap(subscription => subscription.invoices.map(invoice => ({
    ...invoice, organizationName: subscription.organization.name, planName: subscription.plan.name,
  }))), [subscriptions]);

  async function submit(action: string, data: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/platform/billing", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...data }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Billing action failed.");
      setNotice("Billing record saved.");
      await load();
      return result;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Billing action failed.");
      return null;
    } finally { setBusy(false); }
  }

  async function createPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit("create_plan", planForm);
    if (result) setPlanForm({ code: "", name: "", monthlyPrice: "", annualPrice: "", currencyCode: "KES", invoiceDueDays: "7", description: "" });
  }
  async function assignSubscription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit("assign_subscription", assignForm);
    if (result) setAssignForm({ organizationId: "", planId: "", billingCycle: "MONTHLY", trialEndsAt: "" });
  }
  async function createInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit("create_invoice", invoiceForm);
    if (result) setInvoiceForm(current => ({ ...current, periodStart: "", periodEnd: "", dueAt: "" }));
  }
  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await submit("record_payment", paymentForm);
    if (result) setPaymentForm({ invoiceId: "", amount: "", method: "MOBILE_MONEY", reference: "", note: "" });
  }

  return <main className={styles.page}>
    <header className={styles.header}><div><span className={styles.kicker}>PLATFORM REVENUE OPERATIONS</span><h1>Subscriptions and billing</h1><p>Manage plans, organisation subscriptions, invoices and verified payment records.</p></div><button type="button" onClick={() => void load()} disabled={loading || busy}>↻ Refresh</button></header>
    {error && <div className={styles.error} role="alert">{error}</div>}{notice && <div className={styles.notice} role="status">{notice}</div>}
    <section className={styles.summary}><article><span>Plans</span><strong>{plans.length}</strong></article><article><span>Subscriptions</span><strong>{subscriptions.length}</strong></article><article><span>Open invoices</span><strong>{invoices.filter(item => item.status === "OPEN" || item.status === "PARTIALLY_PAID" || item.status === "OVERDUE").length}</strong></article><article><span>Paid invoices</span><strong>{invoices.filter(item => item.status === "PAID").length}</strong></article></section>

    <section className={styles.panel}><div><span className={styles.kicker}>CATALOGUE</span><h2>Create subscription plan</h2></div>
      <form onSubmit={createPlan} className={styles.form}>
        <label>Plan code<input value={planForm.code} onChange={e => setPlanForm(v => ({ ...v, code: e.target.value.toUpperCase() }))} required maxLength={40} placeholder="STARTER" /></label>
        <label>Plan name<input value={planForm.name} onChange={e => setPlanForm(v => ({ ...v, name: e.target.value }))} required maxLength={100} placeholder="Starter" /></label>
        <label>Monthly price<input value={planForm.monthlyPrice} onChange={e => setPlanForm(v => ({ ...v, monthlyPrice: e.target.value }))} required inputMode="decimal" placeholder="1500.00" /></label>
        <label>Annual price<input value={planForm.annualPrice} onChange={e => setPlanForm(v => ({ ...v, annualPrice: e.target.value }))} required inputMode="decimal" placeholder="15000.00" /></label>
        <label>Currency<input value={planForm.currencyCode} onChange={e => setPlanForm(v => ({ ...v, currencyCode: e.target.value.toUpperCase() }))} required maxLength={3} /></label>
        <label>Invoice due days<input value={planForm.invoiceDueDays} onChange={e => setPlanForm(v => ({ ...v, invoiceDueDays: e.target.value }))} required type="number" min="0" max="90" /></label>
        <label className={styles.wide}>Description<input value={planForm.description} onChange={e => setPlanForm(v => ({ ...v, description: e.target.value }))} maxLength={1000} /></label>
        <button disabled={busy}>{busy ? "Saving…" : "Create plan"}</button>
      </form>
      <div className={styles.planList}>{plans.map(plan => <div key={plan.id}><b>{plan.name} · {plan.code}</b><span>{money(plan.monthlyPrice, plan.currencyCode)} / month · {money(plan.annualPrice, plan.currencyCode)} / year · due in {plan.invoiceDueDays} days</span></div>)}</div>
    </section>

    <section className={styles.panel}><div><span className={styles.kicker}>CUSTOMER WORKSPACES</span><h2>Assign subscription</h2></div>
      <form onSubmit={assignSubscription} className={styles.form}>
        <label>Organisation<select value={assignForm.organizationId} onChange={e => setAssignForm(v => ({ ...v, organizationId: e.target.value }))} required><option value="">Choose organisation</option>{organizations.map(org => <option key={org.id} value={org.id}>{org.name} ({org.slug})</option>)}</select></label>
        <label>Plan<select value={assignForm.planId} onChange={e => setAssignForm(v => ({ ...v, planId: e.target.value }))} required><option value="">Choose plan</option>{plans.filter(plan => plan.active).map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label>
        <label>Billing cycle<select value={assignForm.billingCycle} onChange={e => setAssignForm(v => ({ ...v, billingCycle: e.target.value }))}><option value="MONTHLY">Monthly</option><option value="ANNUAL">Annual</option></select></label>
        <label>Optional trial end<input type="date" value={assignForm.trialEndsAt} onChange={e => setAssignForm(v => ({ ...v, trialEndsAt: e.target.value }))} /></label>
        <button disabled={busy || !plans.length || !organizations.length}>Assign subscription</button>
      </form>
      <p className={styles.note}>New subscriptions without a trial start as past due and do not become active until the invoice is fully paid and verified.</p>
    </section>

    <section className={styles.panel}><div><span className={styles.kicker}>INVOICING</span><h2>Create invoice</h2></div>
      <form onSubmit={createInvoice} className={styles.form}>
        <label>Subscription<select value={invoiceForm.subscriptionId} onChange={e => setInvoiceForm(v => ({ ...v, subscriptionId: e.target.value }))} required><option value="">Choose subscription</option>{subscriptions.map(sub => <option key={sub.id} value={sub.id}>{sub.organization.name} · {sub.plan.name}</option>)}</select></label>
        <label>Period start<input type="date" value={invoiceForm.periodStart} onChange={e => setInvoiceForm(v => ({ ...v, periodStart: e.target.value }))} required /></label>
        <label>Period end<input type="date" value={invoiceForm.periodEnd} onChange={e => setInvoiceForm(v => ({ ...v, periodEnd: e.target.value }))} required /></label>
        <label>Due date<input type="date" value={invoiceForm.dueAt} onChange={e => setInvoiceForm(v => ({ ...v, dueAt: e.target.value }))} required /></label>
        <button disabled={busy || !subscriptions.length}>Generate invoice</button>
      </form>
    </section>

    <section className={styles.panel}><div><span className={styles.kicker}>PAYMENT RECONCILIATION</span><h2>Record verified invoice payment</h2></div>
      <form onSubmit={recordPayment} className={styles.form}>
        <label>Invoice<select value={paymentForm.invoiceId} onChange={e => setPaymentForm(v => ({ ...v, invoiceId: e.target.value }))} required><option value="">Choose open invoice</option>{invoices.filter(item => item.status === "OPEN" || item.status === "PARTIALLY_PAID" || item.status === "OVERDUE").map(item => <option key={item.id} value={item.id}>{item.invoiceNumber} · {item.organizationName} · {money(item.amount, item.currencyCode)}</option>)}</select></label>
        <label>Amount received<input value={paymentForm.amount} onChange={e => setPaymentForm(v => ({ ...v, amount: e.target.value }))} required inputMode="decimal" placeholder="1500.00" /></label>
        <label>Method<select value={paymentForm.method} onChange={e => setPaymentForm(v => ({ ...v, method: e.target.value }))}><option value="MOBILE_MONEY">M-Pesa / mobile money</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option><option value="CASH">Cash</option></select></label>
        <label>Provider/bank reference<input value={paymentForm.reference} onChange={e => setPaymentForm(v => ({ ...v, reference: e.target.value }))} required maxLength={120} /></label>
        <label className={styles.wide}>Reconciliation note<input value={paymentForm.note} onChange={e => setPaymentForm(v => ({ ...v, note: e.target.value }))} maxLength={500} /></label>
        <button disabled={busy}>Record verified payment</button>
      </form>
      <p className={styles.note}>Only record funds after an authorised administrator has independently confirmed receipt in the provider or bank statement. Partial payments remain outstanding; a subscription activates only after the full invoice balance is received.</p>
    </section>

    <section className={styles.panel}><div><span className={styles.kicker}>CURRENT SUBSCRIPTIONS</span><h2>Organisation billing status</h2></div>
      {loading ? <p className={styles.note}>Loading billing records…</p> : subscriptions.length === 0 ? <p className={styles.note}>No subscriptions have been assigned yet.</p> : <div className={styles.subscriptionList}>{subscriptions.map(subscription => <article key={subscription.id}>
        <div className={styles.subscriptionHead}><div><b>{subscription.organization.name}</b><span>{subscription.plan.name} · {subscription.billingCycle}</span></div><strong>{subscription.status}</strong></div>
        <p>Period: {day(subscription.currentPeriodStart)} – {day(subscription.currentPeriodEnd)}</p>
        {subscription.invoices.map(invoice => {
          const paid = invoice.payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
          const remaining = Math.max(0, Number(invoice.amount) - paid);
          return <div className={styles.invoice} key={invoice.id}>
            <div><b>{invoice.invoiceNumber}</b><span>{invoice.status} · due {day(invoice.dueAt)}</span></div>
            <div><b>{money(invoice.amount, invoice.currencyCode)}</b><span>Paid {money(String(paid), invoice.currencyCode)} · Remaining {money(String(remaining), invoice.currencyCode)}</span></div>
            {invoice.payments.map(payment => <small key={payment.id}>{payment.method} · {payment.reference} · {money(payment.amount, invoice.currencyCode)}</small>)}
          </div>;
        })}
      </article>)}</div>}
    </section>
  </main>;
}
