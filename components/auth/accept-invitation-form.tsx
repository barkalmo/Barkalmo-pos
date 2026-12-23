"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export function AcceptInvitationForm({ token }: { token: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!token) {
      setError("This invitation link is missing its token. Ask your organization administrator for a new invitation.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, email, password }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error ?? "Unable to accept invitation.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <label htmlFor="invite-email">Invited email</label>
      <input id="invite-email" type="email" autoComplete="email" required maxLength={254}
        value={email} onChange={(event) => setEmail(event.target.value)} />
      <label htmlFor="invite-password">Create password</label>
      <input id="invite-password" type="password" autoComplete="new-password" required minLength={12} maxLength={256}
        value={password} onChange={(event) => setPassword(event.target.value)} />
      <p className="auth-hint">Use at least 12 characters.</p>
      <label htmlFor="invite-confirm-password">Confirm password</label>
      <input id="invite-confirm-password" type="password" autoComplete="new-password" required minLength={12} maxLength={256}
        value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
      {error ? <p className="auth-error" role="alert">{error}</p> : null}
      <button className="auth-submit" type="submit" disabled={busy || !token}>
        {busy ? "Creating account…" : "Accept invitation"}
      </button>
    </form>
  );
}
