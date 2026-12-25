"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

type Branch = { id: string; name: string; code: string; status: string; createdAt?: string };

export function BranchAdministration({ organizationSlug }: { organizationSlug: string }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint = `/api/organizations/${encodeURIComponent(organizationSlug)}/admin/branches`;

  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load branches");
      setBranches(data.branches || []);
      setCanManage(Boolean(data.canManage));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load branches");
    } finally { setLoading(false); }
  }, [endpoint]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function createBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, code }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create branch");
      setName(""); setCode(""); setNotice(`${data.branch.name} was created and assigned to your account.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to create branch"); }
    finally { setSaving(false); }
  }

  async function saveName(id: string) {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name: editName }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update branch");
      setEditing(null); setNotice("Branch name updated."); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to update branch"); }
    finally { setSaving(false); }
  }

  return (
    <div className="org-admin-branch-manager">
      {error ? <p className="org-admin-feedback org-admin-feedback-error" role="alert">{error}</p> : null}
      {notice ? <p className="org-admin-feedback org-admin-feedback-success" role="status">{notice}</p> : null}
      {canManage ? (
        <form className="org-admin-branch-form" onSubmit={createBranch}>
          <div><label htmlFor="branch-name">Branch name</label><input id="branch-name" value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={100} required placeholder="e.g. Westlands branch" /></div>
          <div><label htmlFor="branch-code">Branch code</label><input id="branch-code" value={code} onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} minLength={2} maxLength={20} required placeholder="e.g. WEST" /></div>
          <button type="submit" disabled={saving}>{saving ? "Saving…" : "Create branch"}</button>
        </form>
      ) : null}
      {loading ? <p className="org-admin-empty">Loading branches…</p> : (
        <div className="org-admin-branch-list">
          {branches.map(branch => (
            <article key={branch.id} className="org-admin-branch-row">
              <div className="org-admin-branch-row-main">
                <span className="org-admin-branch-icon">{branch.name.slice(0, 1).toUpperCase()}</span>
                <div>
                  {editing === branch.id ? (
                    <input aria-label="New branch name" value={editName} onChange={event => setEditName(event.target.value)} maxLength={100} minLength={2} />
                  ) : <strong>{branch.name}</strong>}
                  <small>{branch.code} · {branch.status}</small>
                </div>
              </div>
              {canManage ? (
                editing === branch.id ? (
                  <div className="org-admin-row-actions"><button type="button" disabled={saving} onClick={() => void saveName(branch.id)}>Save</button><button type="button" className="org-admin-secondary-button" onClick={() => setEditing(null)}>Cancel</button></div>
                ) : <button type="button" className="org-admin-secondary-button" onClick={() => { setEditing(branch.id); setEditName(branch.name); }}>Edit name</button>
              ) : null}
            </article>
          ))}
          {branches.length === 0 ? <p className="org-admin-empty">No branches are available to this account.</p> : null}
        </div>
      )}
    </div>
  );
}
