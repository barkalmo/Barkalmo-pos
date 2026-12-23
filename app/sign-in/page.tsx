"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function SignInPage() {\n  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password }),
      });

      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "Unable to sign in. Please try again.");
        return;
      }

      router.push("/");
    } catch {
      setError("The sign-in service could not be reached. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-brand-panel">
        <Link className="auth-brand" href="/" aria-label="Barkalmo home">
          <span className="brand-mark">b</span>
          <span className="brand-word">barkalmo<span className="brand-dot">.</span><small>CLOUD POS</small></span>
        </a>
        <div className="auth-brand-copy">
          <span className="eyebrow light-eyebrow">ONE CONNECTED WORKSPACE</span>
          <h1>Run your business with clarity.</h1>
          <p>Point of sale, stock, people and daily operations — brought together in one place.</p>
          <div className="auth-feature-list">
            <span><i>✓</i> Connected business operations</span>
            <span><i>✓</i> Organization and branch access</span>
            <span><i>✓</i> Traceable inventory activity</span>
          </div>
        </div>
        <span className="auth-brand-foot">BARKALMO CLOUD POS · BUSINESS WORKSPACE</span>
      </section>

      <section className="auth-form-panel">
        <div className="auth-form-wrap">
          <span className="auth-mobile-brand">BARKALMO CLOUD POS</span>
          <span className="eyebrow">WELCOME BACK</span>
          <h2>Sign in to your workspace</h2>
          <p className="auth-intro">Use the account credentials provided by your organization administrator.</p>

          <form className="auth-form" onSubmit={submit}>
            <label htmlFor="email">Work email</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              inputMode="email"
              placeholder="you@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={254}
              required
            />

            <div className="auth-password-label">
              <label htmlFor="password">Password</label>
            </div>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={256}
              required
            />

            {error ? <p className="auth-error" role="alert">{error}</p> : null}

            <button className="auth-submit" type="submit" disabled={busy || !email || !password}>
              {busy ? "Signing in…" : "Sign in"}
              <span aria-hidden="true">→</span>
            </button>
          </form>

          <p className="auth-support">Need access? Contact your organization administrator.</p>
          <p className="auth-security"><span>●</span> Secure organization sign-in</p>
        </div>
      </section>
    </main>
  );
}
