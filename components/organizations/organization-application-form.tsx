"use client";

import { useState } from "react";

const initialValues = {
  organizationName: "", requestedSlug: "", businessType: "", contactName: "",
  contactEmail: "", contactPhone: "", country: "Kenya", firstBranchName: "Main branch", notes: "",
  outletCount: "", teamSize: "", priority: "", onboardingWindow: "",
};

export function OrganizationApplicationForm() {
  const [values, setValues] = useState(initialValues);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState("");

  function update(key: keyof typeof initialValues, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setReference("");
    setMessage("");
    const qualification = [
      "Organisation profile",
      `Outlets: ${values.outletCount || "Not specified"}`,
      `Team size: ${values.teamSize || "Not specified"}`,
      `Priority: ${values.priority || "Not specified"}`,
      `Preferred onboarding: ${values.onboardingWindow || "Not specified"}`,
    ].join("\n");
    const payload = {
      ...values,
      notes: [qualification, values.notes.trim()].filter(Boolean).join("\n\n").slice(0, 1200),
    };

    try {
      const response = await fetch("/api/organization-applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Application could not be submitted.");
      setReference(data.applicationReference);
      setMessage(data.message);
      setValues(initialValues);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to submit your application.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="application-form-card">
      <div className="application-form-heading">
        <span>GET STARTED</span>
        <h2>Apply for a business workspace</h2>
        <p>Share a few details so our team can understand your organisation and prepare the right onboarding conversation.</p>
      </div>
      {error && <div className="application-feedback application-feedback-error" role="alert">{error}</div>}
      {reference ? (
        <div className="application-confirmation" role="status" aria-live="polite">
          <span>✓</span>
          <h3>Application received</h3>
          <p>{message}</p>
          <strong>Reference: {reference}</strong>
          <p>Keep this reference for your records. It is not a login or approval code.</p>
        </div>
      ) : (
        <form className="application-form" onSubmit={submit}>
          <div className="application-form-section">
            <span className="application-form-step">01 · ORGANISATION</span>
            <div className="application-form-fields">
              <label>Business / organisation name<input required minLength={2} maxLength={120} value={values.organizationName} onChange={(e) => update("organizationName", e.target.value)} placeholder="e.g. Green Valley Stores" /></label>
              <label>Preferred workspace address<div className="application-slug"><span>barkalmo.cloud/</span><input required minLength={3} maxLength={48} value={values.requestedSlug} onChange={(e) => update("requestedSlug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder="green-valley" /></div><small>Letters, numbers and hyphens. Availability is confirmed during review.</small></label>
              <div className="application-two-col">
                <label>Business type<input required maxLength={80} value={values.businessType} onChange={(e) => update("businessType", e.target.value)} placeholder="Supermarket, pharmacy, wholesaler…" /></label>
                <label>Country<input required maxLength={80} value={values.country} onChange={(e) => update("country", e.target.value)} /></label>
              </div>
              <div className="application-two-col">
                <label>Current number of outlets<select value={values.outletCount} onChange={(e) => update("outletCount", e.target.value)}><option value="">Select an estimate</option><option>1 outlet</option><option>2–5 outlets</option><option>6–15 outlets</option><option>16–50 outlets</option><option>More than 50 outlets</option></select></label>
                <label>Approximate team size<select value={values.teamSize} onChange={(e) => update("teamSize", e.target.value)}><option value="">Select an estimate</option><option>1–5 people</option><option>6–20 people</option><option>21–50 people</option><option>51–150 people</option><option>More than 150 people</option></select></label>
              </div>
            </div>
          </div>

          <div className="application-form-section">
            <span className="application-form-step">02 · MAIN CONTACT</span>
            <div className="application-form-fields">
              <div className="application-two-col">
                <label>Contact person&apos;s full name<input required maxLength={120} value={values.contactName} onChange={(e) => update("contactName", e.target.value)} /></label>
                <label>Work email address<input required type="email" maxLength={254} value={values.contactEmail} onChange={(e) => update("contactEmail", e.target.value)} /></label>
              </div>
              <div className="application-two-col">
                <label>Phone number (optional)<input type="tel" maxLength={40} value={values.contactPhone} onChange={(e) => update("contactPhone", e.target.value)} /></label>
                <label>First branch / outlet name<input required maxLength={100} value={values.firstBranchName} onChange={(e) => update("firstBranchName", e.target.value)} /></label>
              </div>
            </div>
          </div>

          <div className="application-form-section">
            <span className="application-form-step">03 · YOUR PRIORITIES</span>
            <div className="application-form-fields">
              <div className="application-two-col">
                <label>What would help most right now?<select value={values.priority} onChange={(e) => update("priority", e.target.value)}><option value="">Choose a priority</option><option>Faster point-of-sale operations</option><option>Stock and inventory control</option><option>Employee roles and branch controls</option><option>Multi-branch management and reporting</option><option>Customer loyalty and promotions</option><option>Online catalogue and customer orders</option><option>Connecting several business operations</option></select></label>
                <label>When would you like to begin?<select value={values.onboardingWindow} onChange={(e) => update("onboardingWindow", e.target.value)}><option value="">Select a timeframe</option><option>As soon as practical</option><option>Within 30 days</option><option>In 1–3 months</option><option>Just exploring at this stage</option></select></label>
              </div>
              <label>Additional context (optional)<textarea rows={3} maxLength={900} value={values.notes} onChange={(e) => update("notes", e.target.value)} placeholder="Tell us about your operations, current tools or onboarding requirements…" /></label>
            </div>
          </div>

          <button type="submit" disabled={busy}>{busy ? "Submitting application…" : "Submit organisation application"} <span>→</span></button>
          <small className="application-privacy">Submitting this form requests a Barkalmo workspace. It does not create an active account, start a subscription or collect payment. Your details are used to review and respond to this request.</small>
        </form>
      )}
    </section>
  );
}
