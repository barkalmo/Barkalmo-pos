"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./customers.module.css";

type Customer = { id: string; customerCode: string; displayName: string; email: string | null; phone: string | null; address: string | null; notes: string | null; pointsBalance: number; createdAt: string };
type Profile = Customer & { status: string; sales: { id: string; receiptNo: string; status: string; grandTotal: string; createdAt: string; payments: { method: string; amount: string }[] }[]; loyaltyEntries: { id: string; type: string; points: number; note: string | null; createdAt: string; sale: { receiptNo: string } | null }[] };
type Program = { enabled: boolean; earnPointsPerCurrency: string; redemptionValuePerPoint: string; minimumRedemptionPoints: number };
const money = (value: string | number) => Number(value).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Customers({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [program, setProgram] = useState<Program>({ enabled: false, earnPointsPerCurrency: "1", redemptionValuePerPoint: "0.01", minimumRedemptionPoints: 100 });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalCustomers, setTotalCustomers] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [form, setForm] = useState({ customerCode: "", displayName: "", email: "", phone: "", address: "", notes: "" });
  const [editForm, setEditForm] = useState({ displayName: "", email: "", phone: "", address: "", notes: "" });
  const [adjustment, setAdjustment] = useState({ points: "", note: "" });

  const load = useCallback(async () => {
    setError("");
    try {
      const customerParams = new URLSearchParams({ page: "1" });
      if (query.trim()) customerParams.set("q", query.trim());
      const [customerRes, programRes] = await Promise.all([fetch(`${base}/customers?${customerParams.toString()}`, { cache: "no-store" }), fetch(`${base}/loyalty-program`, { cache: "no-store" })]);
      const [customerData, programData] = await Promise.all([customerRes.json(), programRes.json()]);
      if (!customerRes.ok) throw new Error(customerData.error || "Unable to load customers");
      if (!programRes.ok) throw new Error(programData.error || "Unable to load loyalty settings");
      setCustomers(customerData.customers || []);
      setHasMore(Boolean(customerData.hasMore));
      setTotalCustomers(Number(customerData.total) || 0);
      setProgram(programData.program);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load customer management"); }
    finally { setLoading(false); }
  }, [base, query]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(customers.length / 50) + 1) });
      if (query.trim()) params.set("q", query.trim());
      const res = await fetch(`${base}/customers?${params.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to load more customers.");
      setCustomers(current => {
        const ids = new Set(current.map(customer => customer.id));
        return [...current, ...(Array.isArray(data.customers) ? data.customers.filter((customer: Customer) => !ids.has(customer.id)) : [])];
      });
      setHasMore(Boolean(data.hasMore));
      setTotalCustomers(Number(data.total) || 0);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load more customers."); }
    finally { setLoadingMore(false); }
  }, [base, customers.length, hasMore, loadingMore, query]);

  async function openProfile(customer: Customer) {
    setError(""); setNotice("");
    try {
      const res = await fetch(`${base}/customers/${encodeURIComponent(customer.id)}`, { cache: "no-store" });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Unable to open customer");
      setProfile(data.customer);
      setEditForm({ displayName: data.customer.displayName, email: data.customer.email || "", phone: data.customer.phone || "", address: data.customer.address || "", notes: data.customer.notes || "" });
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to open customer"); }
  }

  async function createCustomer(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(`${base}/customers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Customer could not be saved");
      setForm({ customerCode: "", displayName: "", email: "", phone: "", address: "", notes: "" }); setShowCreate(false); setNotice("Customer profile created."); await load(); await openProfile(data.customer);
    } catch (e) { setError(e instanceof Error ? e.message : "Customer could not be saved"); }
    finally { setSaving(false); }
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault(); if (!profile) return; setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(`${base}/customers/${encodeURIComponent(profile.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editForm) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Customer could not be updated");
      setNotice("Customer profile updated."); await openProfile({ ...profile, ...data.customer });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Customer could not be updated"); }
    finally { setSaving(false); }
  }

  async function saveProgram(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(`${base}/loyalty-program`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(program) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Loyalty settings could not be saved");
      setProgram(data.program); setShowSettings(false); setNotice("Loyalty program settings saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Loyalty settings could not be saved"); }
    finally { setSaving(false); }
  }

  async function adjustPoints(e: FormEvent) {
    e.preventDefault(); if (!profile) return; setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(`${base}/customers/${encodeURIComponent(profile.id)}/loyalty`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ points: Number(adjustment.points), note: adjustment.note, idempotencyKey: crypto.randomUUID() }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Points adjustment could not be posted");
      setAdjustment({ points: "", note: "" }); setNotice(`Points balance updated to ${data.pointsBalance.toLocaleString()}.`); await openProfile(profile); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Points adjustment could not be posted"); }
    finally { setSaving(false); }
  }

  const filtered = customers;
  const fields = (value: typeof form, setValue: typeof setForm, includeCode = false) => <div className={styles.fields}>
    {includeCode && <label>Customer number (optional)<input value={value.customerCode} onChange={e => setValue(v => ({ ...v, customerCode: e.target.value }))} placeholder="Auto-generated if blank"/></label>}
    <label>Customer name *<input required value={value.displayName} onChange={e => setValue(v => ({ ...v, displayName: e.target.value }))}/></label>
    <label>Email<input type="email" value={value.email} onChange={e => setValue(v => ({ ...v, email: e.target.value }))}/></label>
    <label>Phone<input value={value.phone} onChange={e => setValue(v => ({ ...v, phone: e.target.value }))}/></label>
    <label>Address<input value={value.address} onChange={e => setValue(v => ({ ...v, address: e.target.value }))}/></label>
  </div>;

  return <main className={styles.page}>
    <header className={styles.header}><div><Link href="/" className={styles.back}>← Workspace overview</Link><p className={styles.eyebrow}>CUSTOMER RELATIONSHIPS</p><h1>Customers & loyalty</h1><p className={styles.subtitle}>Customer profiles, purchase history and organization-controlled rewards.</p></div><div className={styles.actions}><button className={styles.secondary} type="button" onClick={() => setShowSettings(v => !v)}>Loyalty settings</button><button className={styles.primary} type="button" onClick={() => setShowCreate(v => !v)}>+ Add customer</button></div></header>
    {error && <div className={styles.error} role="alert">{error}</div>}{notice && <div className={styles.success} role="status">{notice}</div>}
    <section className={styles.metrics}><article><span>Customer profiles</span><strong>{loading ? "—" : customers.length}</strong></article><article><span>Loyalty program</span><strong className={styles.metricStatus}>{program.enabled ? "Enabled" : "Disabled"}</strong></article><article><span>Minimum redemption</span><strong>{program.minimumRedemptionPoints.toLocaleString()} pts</strong></article></section>
    {showCreate && <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>CUSTOMER DIRECTORY</span><h2>New customer</h2></div></div><form className={styles.form} onSubmit={createCustomer}>{fields(form,setForm,true)}<label>Internal notes<textarea rows={2} value={form.notes} onChange={e => setForm(v => ({...v,notes:e.target.value}))}/></label><div className={styles.formActions}><button type="button" className={styles.secondary} onClick={() => setShowCreate(false)}>Cancel</button><button className={styles.primary} disabled={saving}>{saving?"Saving…":"Create customer"}</button></div></form></section>}
    {showSettings && <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>REWARDS CONFIGURATION</span><h2>Loyalty program rules</h2></div></div><form className={styles.form} onSubmit={saveProgram}><label className={styles.toggle}><input type="checkbox" checked={program.enabled} onChange={e=>setProgram(p=>({...p,enabled:e.target.checked}))}/> Enable loyalty program</label><div className={styles.fields}><label>Points earned per KES 1<input type="number" min="0.0001" max="10000" step="0.0001" required value={program.earnPointsPerCurrency} onChange={e=>setProgram(p=>({...p,earnPointsPerCurrency:e.target.value}))}/></label><label>Redemption value per point (KES)<input type="number" min="0.0001" max="10000" step="0.0001" required value={program.redemptionValuePerPoint} onChange={e=>setProgram(p=>({...p,redemptionValuePerPoint:e.target.value}))}/></label><label>Minimum points to redeem<input type="number" min="1" max="10000000" step="1" required value={program.minimumRedemptionPoints} onChange={e=>setProgram(p=>({...p,minimumRedemptionPoints:Number(e.target.value)}))}/></label></div><p className={styles.hint}>These settings define the organization’s reward policy. Automatic earning and redemption at POS checkout will be connected in the checkout integration step.</p><div className={styles.formActions}><button type="button" className={styles.secondary} onClick={()=>setShowSettings(false)}>Cancel</button><button className={styles.primary} disabled={saving}>{saving?"Saving…":"Save loyalty rules"}</button></div></form></section>}
    <section className={styles.directory}><div className={styles.directoryHeader}><div><span className={styles.eyebrow}>CUSTOMER DIRECTORY</span><h2>Customers</h2></div><div className={styles.directoryTools}><span className={styles.directoryCount}>{customers.length} loaded of {totalCustomers} customers</span><input className={styles.search} placeholder="Search name, number, email or phone…" value={query} onChange={e=>setQuery(e.target.value)}/></div></div>{loading?<div className={styles.empty}>Loading customers…</div>:filtered.length===0?<div className={styles.empty}>No customers found. Add a customer profile to begin.</div>:<div className={styles.customerList}>{filtered.map(c=><button type="button" className={styles.customerRow} key={c.id} onClick={()=>void openProfile(c)}><span className={styles.avatar}>{c.displayName.slice(0,1).toUpperCase()}</span><span className={styles.customerInfo}><strong>{c.displayName}</strong><small>{c.customerCode} · {c.phone||c.email||"No contact details"}</small></span><span className={styles.points}>{c.pointsBalance.toLocaleString()} pts</span><span className={styles.chevron}>›</span></button>)}</div>}{hasMore && <div className={styles.loadMore}><button type="button" className={styles.secondary} onClick={()=>void loadMore()} disabled={loadingMore}>{loadingMore?"Loading…":`Load more customers · ${Math.max(0,totalCustomers-customers.length)} remaining`}</button></div>}</section>
    {profile && <section className={styles.panel}><div className={styles.panelTitle}><div><span className={styles.eyebrow}>CUSTOMER PROFILE · {profile.customerCode}</span><h2>{profile.displayName}</h2><p>{profile.email||"No email"} · {profile.phone||"No phone"}</p></div><button type="button" className={styles.secondary} onClick={()=>setProfile(null)}>Close profile</button></div><div className={styles.profileStats}><article><span>Points balance</span><strong>{profile.pointsBalance.toLocaleString()}</strong></article><article><span>Recent purchases</span><strong>{profile.sales.length}</strong></article><article><span>Member since</span><strong>{new Date(profile.createdAt).toLocaleDateString()}</strong></article></div><div className={styles.profileGrid}><form className={styles.form} onSubmit={saveProfile}><h3>Contact details</h3><div className={styles.fields}><label>Name *<input required value={editForm.displayName} onChange={e=>setEditForm(v=>({...v,displayName:e.target.value}))}/></label><label>Email<input type="email" value={editForm.email} onChange={e=>setEditForm(v=>({...v,email:e.target.value}))}/></label><label>Phone<input value={editForm.phone} onChange={e=>setEditForm(v=>({...v,phone:e.target.value}))}/></label><label>Address<input value={editForm.address} onChange={e=>setEditForm(v=>({...v,address:e.target.value}))}/></label></div><label>Notes<textarea rows={2} value={editForm.notes} onChange={e=>setEditForm(v=>({...v,notes:e.target.value}))}/></label><div className={styles.formActions}><button className={styles.primary} disabled={saving}>{saving?"Saving…":"Save profile"}</button></div></form><form className={styles.form} onSubmit={adjustPoints}><h3>Manual points adjustment</h3><p className={styles.hint}>Use a positive number to award points or a negative number to correct a balance. A reason is required and each adjustment is audited.</p><label>Points (+ / −)<input type="number" step="1" min="-1000000" max="1000000" required value={adjustment.points} onChange={e=>setAdjustment(v=>({...v,points:e.target.value}))}/></label><label>Reason<input required maxLength={300} value={adjustment.note} onChange={e=>setAdjustment(v=>({...v,note:e.target.value}))} placeholder="e.g. Customer service adjustment"/></label><div className={styles.formActions}><button className={styles.secondary} disabled={saving}>{saving?"Posting…":"Post adjustment"}</button></div></form></div><div className={styles.profileGrid}><div><h3>Purchase history</h3>{profile.sales.length===0?<p className={styles.emptySmall}>No linked purchases yet. Select this customer during checkout to link future sales and apply the organization’s loyalty rules.</p>:<div className={styles.history}>{profile.sales.map(s=><div className={styles.historyRow} key={s.id}><span><strong>{s.receiptNo}</strong><small>{new Date(s.createdAt).toLocaleString()}</small></span><span>{s.status}</span><strong>KES {money(s.grandTotal)}</strong></div>)}</div>}</div><div><h3>Loyalty activity</h3>{profile.loyaltyEntries.length===0?<p className={styles.emptySmall}>No points activity recorded yet.</p>:<div className={styles.history}>{profile.loyaltyEntries.map(entry=><div className={styles.historyRow} key={entry.id}><span><strong>{entry.type.replace(/_/g," ")}</strong><small>{new Date(entry.createdAt).toLocaleString()} · {entry.note||"—"}</small></span><strong className={entry.points>=0?styles.positive:styles.negative}>{entry.points>0?"+":""}{entry.points}</strong></div>)}</div>}</div></div></section>}
    <p className={styles.footnote}>Customer records and loyalty balances are organization-scoped. Points adjustments are transactional, reason-coded and audited. POS checkout can now link sales to customers, apply eligible points redemption and award points using the organization’s configured rules.</p>
  </main>;
}
