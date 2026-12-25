"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function SelfRegistrationForm() {
  const router = useRouter();
  const [values, setValues] = useState({
    displayName: "", email: "", password: "", organizationName: "", slug: "", branchName: "Main branch",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function update(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "Unable to create your account.");
        return;
      }
      router.replace(result.redirectTo || "/dashboard");
      router.refresh();
    } catch {
      setError("The registration service could not be reached. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="application-form-card">
      <div className="application-form-heading">
        <span>FREE TEST WORKSPACE</span>
        <h2>Create your Barkalmo account</h2>
        <p>Register and start immediately. No email confirmation or manual approval is required for this testing setup.</p>
      </div>
      {error ? <div className="application-feedback application-feedback-error" role="alert">{error}</div> : null}
      <form className="application-form" onSubmit={submit}>
        <div className="application-form-section">
          <span className="application-form-step">01 · YOUR ACCOUNT</span>
          <div className="application-form-fields">
            <label>Full name<input required minLength={2} maxLength={120} autoComplete="name" value={values.displayName} onChange={(e) => update("displayName", e.target.value)} placeholder="Your name" /></label>
            <label>Email address<input required type="email" maxLength={254} autoComplete="email" value={values.email} onChange={(e) => update("email", e.target.value)} placeholder="you@example.com" /><small>Used for sign-in only. No verification email will be sent.</small></label>
            <label>Password<input required type="password" minLength={12} maxLength={256} autoComplete="new-password" value={values.password} onChange={(e) => update("password", e.target.value)} placeholder="At least 12 characters" /><small>Use a unique password. You can sign in immediately after registration.</small></label>
          </div>
        </div>
        <div className="application-form-section">
          <span className="application-form-step">02 · YOUR WORKSPACE</span>
          <div className="application-form-fields">
            <label>Business / organisation name<input required minLength={2} maxLength={120} value={values.organizationName} onChange={(e) => update("organizationName", e.target.value)} placeholder="e.g. Green Valley Stores" /></label>
            <label>Workspace address<div className="application-slug"><span>barkalmo.cloud/</span><input required minLength={3} maxLength={48} value={values.slug} onChange={(e) => update("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder="green-valley" /></div><small>Use lowercase letters, numbers and hyphens.</small></label>
            <label>First branch name<input required minLength={2} maxLength={100} value={values.branchName} onChange={(e) => update("branchName", e.target.value)} /></label>
          </div>
        </div>
        <button type="submit" disabled={busy}>{busy ? "Creating your workspace…" : "Create account and start testing"} <span>→</span></button>
        <small className="application-privacy">This creates an active organisation and owner account immediately. Testing registration is open; keep this mode limited to your testing environment before public production launch.</small>
      </form>
    </section>
  );
}
