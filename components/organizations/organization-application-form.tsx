"use client";

import { useState } from "react";

export function OrganizationApplicationForm() {
  const [values, setValues] = useState({
    organizationName: "", requestedSlug: "", businessType: "", contactName: "",
    contactEmail: "", contactPhone: "", country: "Kenya", firstBranchName: "Main branch", notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState("");
  function update(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setReference(""); setMessage("");
    try {
      const response = await fetch("/api/organization-applications", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Application could not be submitted.");
      setReference(data.applicationReference); setMessage(data.message);
      setValues({ organizationName: "", requestedSlug: "", businessType: "", contactName: "", contactEmail: "", contactPhone: "", country: "Kenya", firstBranchName: "Main branch", notes: "" });
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to submit your application."); }
    finally { setBusy(false); }
  }
  return (
    <section className="application-form-card">
      <div className="application-form-heading"><span>GET STARTED</span><h2>Apply for a business workspace</h2><p>Tell us about your organisation and the person who will manage it.</p></div>
      {error && <div className="application-feedback application-feedback-error" role="alert">{error}</div>}
      {reference ? <div className="application-confirmation" role="status"><span>✓</span><h3>Application received</h3><p>{message}</p><strong>Reference: {reference}</strong><p>Keep this reference for your records. It is not a login or approval code.</p></div> : <form className="application-form" onSubmit={submit}>
        <label>Business / organisation name<input required minLength={2} maxLength={120} value={values.organizationName} onChange={(e) => update("organizationName", e.target.value)} placeholder="e.g. Green Valley Stores" /></label>
        <label>Preferred workspace address<div className="application-slug"><span>barkalmo.cloud/</span><input required minLength={3} maxLength={48} value={values.requestedSlug} onChange={(e) => update("requestedSlug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder="green-valley" /></div><small>Letters, numbers and hyphens. Availability is confirmed during review.</small></label>
        <div className="application-two-col"><label>Business type<input required maxLength={80} value={values.businessType} onChange={(e) => update("businessType", e.target.value)} placeholder="Supermarket, pharmacy, wholesaler…" /></label><label>Country<input required maxLength={80} value={values.country} onChange={(e) => update("country", e.target.value)} /></label></div>
        <div className="application-two-col"><label>Contact person&apos;s full name<input required maxLength={120} value={values.contactName} onChange={(e) => update("contactName", e.target.value)} /></label><label>Work email address<input required type="email" maxLength={254} value={values.contactEmail} onChange={(e) => update("contactEmail", e.target.value)} /></label></div>
        <div className="application-two-col"><label>Phone number (optional)<input type="tel" maxLength={40} value={values.contactPhone} onChange={(e) => update("contactPhone", e.target.value)} /></label><label>First branch / outlet name<input required maxLength={100} value={values.firstBranchName} onChange={(e) => update("firstBranchName", e.target.value)} /></label></div>
        <label>Anything else we should know? (optional)<textarea rows={3} maxLength={1200} value={values.notes} onChange={(e) => update("notes", e.target.value)} placeholder="Number of outlets, type of operations, onboarding needs…" /></label>
        <button type="submit" disabled={busy}>{busy ? "Submitting…" : "Submit organisation application"} <span>→</span></button>
        <small className="application-privacy">Submitting this form requests a Barkalmo workspace. It does not create an active account, start a subscription or collect payment.</small>
      </form>}
    </section>
  );
}
