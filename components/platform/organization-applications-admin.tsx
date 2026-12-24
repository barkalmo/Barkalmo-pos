"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type Application = {
  id: string; organizationName: string; requestedSlug: string; businessType: string;
  contactName: string; contactEmail: string; contactPhone: string | null; country: string;
  firstBranchName: string; notes: string | null; status: "PENDING" | "APPROVED" | "REJECTED";
  reviewNote: string | null; reviewedAt: string | null; createdAt: string; organizationId: string | null;
  reviewedBy: { displayName: string; email: string } | null;
};

export function OrganizationApplicationsAdmin() {
  const [items, setItems] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [invitationUrl, setInvitationUrl] = useState("");
  const [filter, setFilter] = useState("PENDING");
  const [notes, setNotes] = useState<Record<string,string>>({});

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/platform/organization-applications?status=${filter}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load applications.");
      setItems(data.applications || []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load applications."); }
    finally { setLoading(false); }
  }, [filter]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function review(item: Application, decision: "APPROVE" | "REJECT") {
    const prompt = decision === "APPROVE"
      ? `Approve ${item.organizationName} and provision its first branch and owner access?`
      : `Reject the application from ${item.organizationName}?`;
    if (!window.confirm(prompt)) return;
    setBusyId(item.id); setError(""); setNotice(""); setInvitationUrl("");
    try {
      const response = await fetch(`/api/platform/organization-applications/${encodeURIComponent(item.id)}/review`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reviewNote: notes[item.id] || "" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Review action failed.");
      if (data.invitationUrl) setInvitationUrl(data.invitationUrl);
      setNotice(decision === "APPROVE"
        ? `Organisation provisioned: ${data.organization.name} (${data.organization.slug}). Owner access: ${data.ownerAccess === "existing_account_linked" ? "linked to the existing account" : "invitation created"}.`
        : "Application rejected.");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Review action failed."); }
    finally { setBusyId(""); }
  }

  async function copyInvitation() {
    try { await navigator.clipboard.writeText(invitationUrl); setNotice("Owner invitation link copied. Deliver it privately to the applicant."); }
    catch { setError("Clipboard access was blocked. Select and copy the invitation link manually."); }
  }

  return <main className="platform-applications">
    <header className="platform-applications-header"><div><Link href="/" className="platform-back">← Workspace</Link><span className="platform-kicker">BARKALMO PLATFORM OPERATIONS</span><h1>Organisation applications</h1><p>Review businesses requesting a Barkalmo Cloud POS workspace.</p></div><button type="button" onClick={() => { setLoading(true); void load(); }} disabled={loading}>↻ Refresh</button></header>
    {error && <div className="platform-message platform-error" role="alert">{error}</div>}
    {notice && <div className="platform-message platform-success" role="status">{notice}</div>}
    {invitationUrl && <section className="platform-owner-link"><strong>Initial owner invitation — confidential</strong><p>This is a one-time account setup link. Share it privately with the applicant only.</p><div><input readOnly aria-label="Owner invitation link" value={invitationUrl} /><button type="button" onClick={() => void copyInvitation()}>Copy link</button></div></section>}
    <div className="platform-filter"><label>Application status <select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="PENDING">Awaiting review</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="ALL">All applications</option></select></label><span>{items.length} records shown</span></div>
    {loading ? <p className="platform-empty">Loading applications…</p> : items.length === 0 ? <p className="platform-empty">No applications in this view.</p> : <div className="platform-application-list">{items.map((item) => <article className="platform-application-card" key={item.id}>
      <div className="platform-application-top"><div><span className={`platform-status platform-status-${item.status.toLowerCase()}`}>{item.status.toLowerCase()}</span><h2>{item.organizationName}</h2><p>{item.businessType} · {item.country}</p></div><time>{new Date(item.createdAt).toLocaleString()}</time></div>
      <div className="platform-application-details"><div><small>Requested address</small><strong>barkalmo.cloud/{item.requestedSlug}</strong></div><div><small>First branch</small><strong>{item.firstBranchName}</strong></div><div><small>Applicant</small><strong>{item.contactName}</strong><a href={`mailto:${item.contactEmail}`}>{item.contactEmail}</a>{item.contactPhone && <span>{item.contactPhone}</span>}</div></div>
      {item.notes && <p className="platform-applicant-notes">{item.notes}</p>}
      {item.status === "PENDING" ? <div className="platform-review"><label>Internal review note<textarea rows={2} maxLength={1000} value={notes[item.id] || ""} onChange={(e) => setNotes((current) => ({ ...current, [item.id]: e.target.value }))} placeholder="Optional internal note…" /></label><div><button className="platform-reject" type="button" disabled={busyId === item.id} onClick={() => void review(item,"REJECT")}>Reject</button><button className="platform-approve" type="button" disabled={busyId === item.id} onClick={() => void review(item,"APPROVE")}>{busyId === item.id ? "Processing…" : "Approve & provision workspace"}</button></div></div> : <div className="platform-reviewed-note"><p>{item.reviewNote ? `Review note: ${item.reviewNote}` : "No review note."}</p>{item.reviewedBy && <p>Reviewed by {item.reviewedBy.displayName} ({item.reviewedBy.email})</p>}{item.reviewedAt && <p>Reviewed {new Date(item.reviewedAt).toLocaleString()}</p>}{item.organizationId && <p>Organisation ID: {item.organizationId}</p>}</div>}
    </article>)}</div>}
    <p className="platform-boundary">Only accounts with an active platform-admin grant can access this screen. Approval provisions the organisation, its first branch and an initial owner role. Subscription billing and automated email delivery are not connected yet.</p>
  </main>;
}
