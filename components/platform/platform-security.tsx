"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Session = {
  id: string; createdAt: string; expiresAt: string; lastSeenAt: string | null;
  userAgent: string | null; user: { id: string; displayName: string; email: string }; isCurrent: boolean;
};
type Event = {
  id: string; action: string; sessionId: string | null; createdAt: string;
  actor: { displayName: string; email: string };
  targetUser: { displayName: string; email: string } | null;
};

function deviceLabel(userAgent: string | null) {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : "Browser";
  const os = /Windows/.test(userAgent) ? "Windows" : /Android/.test(userAgent) ? "Android" : /iPhone|iPad|iPod/.test(userAgent) ? "iOS" : /Mac OS/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : "Device";
  return os + " · " + browser;
}

export function PlatformSecurity() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (nextPage = 1) => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (query.trim()) params.set("q", query.trim());
      const response = await fetch("/api/platform/security/sessions?" + params.toString(), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load security sessions");
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      setEvents(Array.isArray(data.events) ? data.events : []);
      setPage(data.page || nextPage); setHasMore(Boolean(data.hasMore)); setTotal(data.total || 0);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load security sessions"); }
    finally { setLoading(false); }
  }, [query]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(1); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function revoke(session: Session) {
    if (session.isCurrent) return;
    if (!window.confirm("Revoke this active session for " + session.user.displayName + "? The device will need to sign in again.")) return;
    setBusyId(session.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/platform/security/sessions/" + encodeURIComponent(session.id), { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to revoke session");
      setNotice("Session revoked. The device will be required to sign in again.");
      await load(page);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to revoke session"); }
    finally { setBusyId(""); }
  }

  return <main className="platform-applications">
    <header className="platform-applications-header">
      <div><Link className="platform-back" href="/platform">← Platform overview</Link><span className="platform-kicker">BARKALMO PLATFORM OPERATIONS</span><h1>Security & sessions</h1><p>Review active account sessions and revoke access when a device should no longer be signed in.</p></div>
      <button type="button" onClick={() => void load(page)} disabled={loading}>Refresh</button>
    </header>
    {error && <p className="platform-message platform-error" role="alert">{error}</p>}
    {notice && <p className="platform-message platform-success" role="status">{notice}</p>}
    <section className="platform-applications-details" aria-label="Session summary">
      <div><small>ACTIVE SESSIONS</small><strong>{loading ? "—" : total}</strong></div>
      <div><small>VISIBLE THIS PAGE</small><strong>{loading ? "—" : sessions.length}</strong></div>
      <div><small>RECENT SECURITY EVENTS</small><strong>{loading ? "—" : events.length}</strong></div>
      <div><small>SESSION CONTROL</small><strong>Enabled</strong></div>
    </section>
    <section className="platform-security-panel">
      <div className="platform-security-heading"><div><span className="platform-kicker">ACCOUNT ACCESS</span><h2>Active sessions</h2><p>Sessions are listed by account. Your current platform session cannot be revoked from this screen.</p></div><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name or email…" aria-label="Search sessions by user" /></div>
      <div className="platform-directory-table-wrap"><table className="platform-directory-table"><thead><tr><th>Account</th><th>Device</th><th>Created</th><th>Last seen</th><th>Expires</th><th>Action</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={6}>Loading active sessions…</td></tr> : sessions.length === 0 ? <tr><td colSpan={6}>No active sessions found.</td></tr> : sessions.map(session => <tr key={session.id}>
          <td><strong>{session.user.displayName}</strong><small>{session.user.email}</small>{session.isCurrent && <span className="platform-security-current">CURRENT SESSION</span>}</td>
          <td>{deviceLabel(session.userAgent)}<small>{session.userAgent ? session.userAgent.slice(0, 110) : "Device details unavailable"}</small></td>
          <td>{new Date(session.createdAt).toLocaleString()}</td>
          <td>{session.lastSeenAt ? new Date(session.lastSeenAt).toLocaleString() : "Not recorded"}</td>
          <td>{new Date(session.expiresAt).toLocaleString()}</td>
          <td><button className="platform-security-revoke" type="button" disabled={session.isCurrent || busyId === session.id} onClick={() => void revoke(session)}>{session.isCurrent ? "Current" : busyId === session.id ? "Revoking…" : "Revoke"}</button></td>
        </tr>)}
      </tbody></table></div>
      <div className="platform-directory-footer"><span>{total} active sessions · Page {page}</span><div><button type="button" disabled={loading || page <= 1} onClick={() => void load(page - 1)}>Previous</button><button type="button" disabled={loading || !hasMore} onClick={() => void load(page + 1)}>Next</button></div></div>
    </section>
    <section className="platform-security-panel">
      <div className="platform-security-heading"><div><span className="platform-kicker">AUDIT TRAIL</span><h2>Recent security events</h2><p>Administrative session revocations are recorded with actor, target account and timestamp.</p></div></div>
      {events.length === 0 ? <p className="platform-empty">No platform security events have been recorded yet.</p> : <div className="platform-security-events">{events.map(event => <article key={event.id}><div><strong>{event.action.replace(/_/g, " ")}</strong><p>{event.targetUser ? event.targetUser.displayName + " · " + event.targetUser.email : "Account unavailable"}</p><small>By {event.actor.displayName} · {event.actor.email}</small></div><time>{new Date(event.createdAt).toLocaleString()}</time></article>)}</div>}
    </section>
    <p className="platform-boundary">Session revocation affects only the selected session. It does not disable the account or change organization memberships. The platform administrator&apos;s current session is protected from accidental revocation.</p>
  </main>;
}
