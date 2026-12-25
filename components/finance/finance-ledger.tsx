"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./finance-ledger.module.css";

type Entry = { id: string; type: "EXPENSE" | "INCOME"; category: string; description: string; amount: string; paymentMethod: string; reference: string | null; entryDate: string; createdAt: string; createdBy: { displayName: string } };
type Month = { income: string; expenses: string; incomeCount: number; expenseCount: number };
const methods = ["CASH", "MOBILE_MONEY", "CARD", "BANK_TRANSFER", "CREDIT"];
const money = (value: string, currencyCode: string) => new Intl.NumberFormat("en", { style: "currency", currency: currencyCode, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
const today = () => new Date().toISOString().slice(0, 10);

export function FinanceLedger({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const endpoint = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/finance`, [organizationSlug, branchId]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [month, setMonth] = useState<Month>({ income: "0", expenses: "0", incomeCount: 0, expenseCount: 0 });
  const [canManage, setCanManage] = useState(false);
  const [currencyCode, setCurrencyCode] = useState("KES");
  const [timeZone, setTimeZone] = useState("Africa/Nairobi");
  const [type, setType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [reference, setReference] = useState("");
  const [entryDate, setEntryDate] = useState(today());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load finance ledger");
      setEntries(data.entries);
      setMonth(data.month);
      setCanManage(data.canManage);
      setCurrencyCode(data.currencyCode || "KES");
      setTimeZone(data.timeZone || "Africa/Nairobi");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load finance ledger"); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function createEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, category, description, amount, paymentMethod, reference, entryDate }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to record entry");
      setCategory(""); setDescription(""); setAmount(""); setReference(""); setEntryDate(today());
      setNotice(`${type === "EXPENSE" ? "Expense" : "Income"} recorded.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to record entry"); }
    finally { setSaving(false); }
  }

  async function voidEntry(entry: Entry) {
    const reason = window.prompt(`Why should this ${entry.type.toLowerCase()} entry be voided? The record will remain in the audit trail.`);
    if (reason === null) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: entry.id, reason }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to void entry");
      setNotice("Entry voided. Its audit record is retained.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to void entry"); }
    finally { setSaving(false); }
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <div><div className={styles.links}><Link href="/" className={styles.back}>← Workspace overview</Link><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/cashout`} className={styles.back}>Cashout →</Link></div><p className={styles.eyebrow}>BRANCH MANAGEMENT / FINANCE</p><h1>Finance ledger</h1><p className={styles.subtitle}>Record branch income and expenses. Posted entries are retained and can only be voided with a reason.</p></div>
      <span className={styles.tag}>{currencyCode} · Branch ledger · {timeZone}</span>
    </header>
    {error && <div className={styles.error} role="alert">{error}</div>}
    {notice && <div className={styles.notice} role="status">{notice}</div>}
    <section className={styles.metrics}>
      <article><span>Month income</span><strong>{money(month.income, currencyCode)}</strong><small>{month.incomeCount} entries</small></article>
      <article><span>Month expenses</span><strong>{money(month.expenses, currencyCode)}</strong><small>{month.expenseCount} entries</small></article>
      <article><span>Net movement</span><strong>{money((Number(month.income) - Number(month.expenses)).toFixed(2), currencyCode)}</strong><small>Income less expenses · current month</small></article>
    </section>
    {canManage && <section className={styles.panel}>
      <p className={styles.eyebrow}>NEW LEDGER ENTRY</p><h2>Record income or expense</h2>
      <form className={styles.form} onSubmit={createEntry}>
        <label>Entry type<select value={type} onChange={e => setType(e.target.value as "EXPENSE" | "INCOME")}><option value="EXPENSE">Expense</option><option value="INCOME">Income</option></select></label>
        <label>Category<input required maxLength={80} value={category} onChange={e => setCategory(e.target.value)} placeholder={type === "EXPENSE" ? "e.g. Rent, utilities, transport" : "e.g. Service income, other receipts"} /></label>
        <label>Amount ({currencyCode})<input required inputMode="decimal" pattern="\d+(\.\d{1,2})?" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>Payment method<select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>{methods.map(method => <option key={method} value={method}>{method.replace(/_/g, " ")}</option>)}</select></label>
        <label>Entry date<input type="date" required value={entryDate} onChange={e => setEntryDate(e.target.value)} /></label>
        <label>Reference (optional)<input maxLength={120} value={reference} onChange={e => setReference(e.target.value)} placeholder="Receipt, invoice or transaction ref" /></label>
        <label className={styles.wide}>Description<input required maxLength={500} value={description} onChange={e => setDescription(e.target.value)} placeholder="What was this payment for?" /></label>
        <button className={styles.primary} disabled={saving}>{saving ? "Saving…" : `Record ${type === "EXPENSE" ? "expense" : "income"}`}</button>
      </form>
    </section>}
    <section className={styles.panel}>
      <div className={styles.panelHead}><div><p className={styles.eyebrow}>LEDGER / RECENT ACTIVITY</p><h2>Branch entries</h2></div><span className={styles.count}>{entries.length} shown · latest 250</span></div>
      {loading ? <p className={styles.help}>Loading finance ledger…</p> : entries.length === 0 ? <p className={styles.help}>No finance entries have been recorded for this branch yet.</p> : <div className={styles.table}><table><thead><tr><th>Date</th><th>Type</th><th>Category / description</th><th>Payment</th><th>Reference</th><th>Recorded by</th><th>Amount</th>{canManage && <th>Action</th>}</tr></thead><tbody>{entries.map(entry => <tr key={entry.id}><td>{entry.entryDate}</td><td><span className={entry.type === "EXPENSE" ? styles.expense : styles.income}>{entry.type}</span></td><td><strong>{entry.category}</strong><small>{entry.description}</small></td><td>{entry.paymentMethod.replace(/_/g, " ")}</td><td>{entry.reference || "—"}</td><td>{entry.createdBy.displayName}</td><td className={styles.amount}>{money(entry.amount, currencyCode)}</td>{canManage && <td><button className={styles.void} disabled={saving} onClick={() => voidEntry(entry)}>Void</button></td>}</tr>)}</tbody></table></div>}
      <p className={styles.help}>Voided entries are excluded from totals and the active ledger list. The original record and void reason remain in the organization audit history.</p>
    </section>
  </main>;
}
