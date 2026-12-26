"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

type Role = { id: string; key: string; name: string; description: string | null; isDefault: boolean; permissions: { code: string; description: string }[] };
type PermissionOption = { code: string; description: string };
type Employee = { membershipId: string; user: { id: string; email: string; displayName: string; status: string }; startsAt: string; expiresAt: string | null; roles: { id: string; key: string; name: string }[] };
type Invitation = { id: string; email: string; displayName: string; createdAt: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; status: string; roles: { id: string; key: string; name: string }[] };
type AvailableEmployee = { membershipId: string; displayName: string; email: string; otherBranchCount: number; roles: string[] };

export function EmployeeAdmin({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/employees`, [organizationSlug, branchId]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeesTotal, setEmployeesTotal] = useState(0);
  const [employeesHasMore, setEmployeesHasMore] = useState(false);
  const [loadingMoreEmployees, setLoadingMoreEmployees] = useState(false);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [availableEmployees, setAvailableEmployees] = useState<AvailableEmployee[]>([]);
  const [availableSearch, setAvailableSearch] = useState("");
  const [loadingAvailable, setLoadingAvailable] = useState(false);
  const [availableHasMore, setAvailableHasMore] = useState(false);
  const [canInvite, setCanInvite] = useState(false);
  const [canAssign, setCanAssign] = useState(false);
  const [canManageRoles, setCanManageRoles] = useState(false);
  const [permissionOptions, setPermissionOptions] = useState<PermissionOption[]>([]);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleDescription, setNewRoleDescription] = useState("");
  const [newRolePermissions, setNewRolePermissions] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [inviteUrl, setInviteUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const employeeParams = new URLSearchParams({ page: "1" });
      if (employeeSearch.trim()) employeeParams.set("q", employeeSearch.trim());
      const [employeeResponse, invitationResponse, roleResponse] = await Promise.all([
        fetch(`${base}?${employeeParams.toString()}`, { cache: "no-store" }),
        fetch(`${base}/invitations`, { cache: "no-store" }),
        fetch(`${base}/roles`, { cache: "no-store" }),
      ]);
      const employeeData = await employeeResponse.json();
      if (!employeeResponse.ok) throw new Error(employeeData.error || "Could not load employee roster");
      setEmployees(employeeData.employees || []);
      setEmployeesTotal(Number(employeeData.total) || 0);
      setEmployeesHasMore(Boolean(employeeData.hasMore));
      if (invitationResponse.ok) {
        const data = await invitationResponse.json();
        setInvitations(data.invitations || []);
      } else if (invitationResponse.status !== 403) {
        const data = await invitationResponse.json();
        throw new Error(data.error || "Could not load invitations");
      } else setInvitations([]);
      if (roleResponse.ok) {
        const data = await roleResponse.json();
        setRoles(data.roles || []);
        setCanInvite(Boolean(data.capabilities?.canInvite));
        setCanAssign(Boolean(data.capabilities?.canAssign));
        setCanManageRoles(Boolean(data.capabilities?.canManage));
        setPermissionOptions(Array.isArray(data.permissionCatalogue) ? data.permissionCatalogue : []);
      } else if (roleResponse.status === 403) {
        setRoles([]); setCanInvite(false); setCanAssign(false);
      } else {
        const data = await roleResponse.json();
        throw new Error(data.error || "Could not load roles");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load employee administration");
    } finally { setLoading(false); }
  }, [base, employeeSearch]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);

  const loadAvailableEmployees = useCallback(async () => {
    if (!canInvite) return;
    setLoadingAvailable(true);
    try {
      const params = new URLSearchParams({ page: "1" });
      if (availableSearch.trim()) params.set("q", availableSearch.trim());
      const response = await fetch(`${base}/branch-access?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load employees without branch access");
      setAvailableEmployees(Array.isArray(data.memberships) ? data.memberships : []);
      setAvailableHasMore(Boolean(data.hasMore));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load employees without branch access");
    } finally { setLoadingAvailable(false); }
  }, [base, canInvite, availableSearch]);

  useEffect(() => {
    if (!canInvite) return;
    const timer = window.setTimeout(() => { void loadAvailableEmployees(); }, 250);
    return () => window.clearTimeout(timer);
  }, [loadAvailableEmployees]);


  const loadMoreEmployees = useCallback(async () => {
    if (loadingMoreEmployees || !employeesHasMore) return;
    setLoadingMoreEmployees(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(employees.length / 50) + 1) });
      if (employeeSearch.trim()) params.set("q", employeeSearch.trim());
      const response = await fetch(`${base}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more employees");
      setEmployees(current => {
        const ids = new Set(current.map(employee => employee.membershipId));
        return [...current, ...(Array.isArray(data.employees) ? data.employees.filter((employee: Employee) => !ids.has(employee.membershipId)) : [])];
      });
      setEmployeesTotal(Number(data.total) || 0);
      setEmployeesHasMore(Boolean(data.hasMore));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load more employees"); }
    finally { setLoadingMoreEmployees(false); }
  }, [base, employees.length, employeeSearch, loadingMoreEmployees, employeesHasMore]);

  async function createRole(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(base + "/roles", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newRoleName, description: newRoleDescription, permissionCodes: newRolePermissions }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Role could not be created");
      setNewRoleName(""); setNewRoleDescription(""); setNewRolePermissions([]);
      setNotice("Custom role created."); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Role creation failed"); }
    finally { setBusy(false); }
  }

  async function createInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice(""); setInviteUrl("");
    try {
      const response = await fetch(`${base}/invitations`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: name, email, roleIds: selectedRoles }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Invitation could not be created");
      setInviteUrl(data.inviteUrl);
      setName(""); setEmail(""); setSelectedRoles([]);
      setNotice("Invitation created. Copy the private link and deliver it securely to the employee.");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Invitation failed"); }
    finally { setBusy(false); }
  }

  async function revokeInvitation(id: string) {
    if (!window.confirm("Revoke this pending invitation? The link will stop working.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${base}/invitations/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Invitation could not be revoked");
      setNotice("Invitation revoked."); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not revoke invitation"); }
    finally { setBusy(false); }
  }

  async function changeRole(membershipId: string, roleId: string, action: "add" | "remove") {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(action === "add" ? base : `${base}/${encodeURIComponent(membershipId)}/roles/${encodeURIComponent(roleId)}`, {
        method: action === "add" ? "POST" : "DELETE",
        headers: action === "add" ? { "Content-Type": "application/json" } : undefined,
        body: action === "add" ? JSON.stringify({ membershipId, roleId }) : undefined,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Role update failed");
      setNotice(action === "add" ? "Role assigned." : "Role removed."); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Role update failed"); }
    finally { setBusy(false); }
  }

  const loadMoreAvailableEmployees = useCallback(async () => {
    if (loadingAvailable || !availableHasMore) return;
    setLoadingAvailable(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(Math.floor(availableEmployees.length / 50) + 1) });
      if (availableSearch.trim()) params.set("q", availableSearch.trim());
      const response = await fetch(`${base}/branch-access?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load more employees");
      setAvailableEmployees(current => {
        const ids = new Set(current.map(employee => employee.membershipId));
        return [...current, ...(Array.isArray(data.memberships) ? data.memberships.filter((employee: AvailableEmployee) => !ids.has(employee.membershipId)) : [])];
      });
      setAvailableHasMore(Boolean(data.hasMore));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load more employees");
    } finally { setLoadingAvailable(false); }
  }, [base, availableEmployees.length, availableSearch, availableHasMore, loadingAvailable]);

  async function changeBranchAccess(membershipId: string, action: "add" | "remove") {
    if (action === "remove" && !window.confirm("Remove this employee's access to the current branch? Their access to other branches will remain unchanged.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(action === "add" ? `${base}/branch-access` : `${base}/branch-access/${encodeURIComponent(membershipId)}`, {
        method: action === "add" ? "POST" : "DELETE",
        headers: action === "add" ? { "Content-Type": "application/json" } : undefined,
        body: action === "add" ? JSON.stringify({ membershipId }) : undefined,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Branch access update failed");
      setNotice(action === "add" ? "Employee branch access granted." : "Employee branch access removed.");
      await Promise.all([load(), loadAvailableEmployees()]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Branch access update failed");
    } finally { setBusy(false); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(inviteUrl); setNotice("Invitation link copied."); }
    catch { setError("Clipboard access was blocked. Select and copy the link manually."); }
  }

  return (
    <main className="employee-admin">
      <header className="employee-admin-header">
        <div><Link href="/" className="employee-back">← Workspace overview</Link><p className="employee-eyebrow">PEOPLE & ACCESS</p><h1>Employee administration</h1><p>Manage branch staff, organization roles and secure onboarding.</p></div>
        <div className="employee-header-actions"><Link className="employee-refresh" href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/leave`}>Leave management →</Link><Link className="employee-refresh" href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/attendance`}>Attendance & calendar →</Link><button type="button" className="employee-refresh" onClick={() => { setLoading(true); void load(); }} disabled={loading || busy}>↻ Refresh</button></div>
      </header>
      {error && <div className="employee-alert employee-alert-error" role="alert">{error}</div>}
      {notice && <div className="employee-alert employee-alert-success" role="status">{notice}</div>}
      {inviteUrl && <section className="employee-invite-link"><div><strong>Private invitation link</strong><p>This link grants account setup for the invited email and expires in 48 hours. Anyone holding it may attempt acceptance; share it privately.</p></div><div className="employee-link-row"><input aria-label="Invitation link" readOnly value={inviteUrl} /><button type="button" onClick={() => void copyLink()}>Copy link</button></div></section>}
      <div className="employee-admin-grid">
        <section className="employee-panel employee-roster">
          <div className="employee-panel-heading"><div><span className="employee-eyebrow">BRANCH TEAM</span><h2>Employees <span>{employees.length}</span></h2></div></div>
          <div className="employee-directory-tools"><span>{employees.length} loaded · {employeesTotal} total</span><input value={employeeSearch} onChange={event => setEmployeeSearch(event.target.value)} placeholder="Search employee name or email…" aria-label="Search employees" /></div>
          {loading ? <p className="employee-muted">Loading employee records…</p> : employees.length === 0 ? <p className="employee-empty">No active employees are assigned to this branch yet.</p> : <div className="employee-table-wrap"><table><thead><tr><th>Employee</th><th>Assigned roles</th><th>Manage role</th><th>Branch access</th></tr></thead><tbody>{employees.map((employee) => <tr key={employee.membershipId}><td><strong>{employee.user.displayName}</strong><small>{employee.user.email}</small><small>{employee.user.status.toLowerCase()}</small></td><td><div className="employee-role-chips">{employee.roles.map((role) => <span key={role.id}>{role.name}{canAssign && <button type="button" aria-label={`Remove ${role.name}`} disabled={busy} onClick={() => void changeRole(employee.membershipId, role.id, "remove")}>×</button>}</span>)}</div></td><td>{canAssign ? <select aria-label={`Assign role to ${employee.user.displayName}`} value="" disabled={busy || roles.length === 0} onChange={(event) => { if (event.target.value) void changeRole(employee.membershipId, event.target.value, "add"); }}><option value="">Add a role…</option>{roles.filter((role) => !employee.roles.some((assigned) => assigned.id === role.id)).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select> : <span className="employee-muted">View only</span>}</td><td>{canInvite ? <button type="button" className="employee-danger-link" disabled={busy} onClick={() => void changeBranchAccess(employee.membershipId, "remove")}>Remove access</button> : <span className="employee-muted">View only</span>}</td></tr>)}</tbody></table></div>}
          {employeesHasMore && <div className="employee-load-more"><button type="button" onClick={() => void loadMoreEmployees()} disabled={loadingMoreEmployees}>{loadingMoreEmployees ? "Loading…" : `Load more employees · ${Math.max(0, employeesTotal - employees.length)} remaining`}</button></div>}
        </section>
        <section className="employee-panel employee-invite-panel">
          <span className="employee-eyebrow">ONBOARDING</span><h2>Invite an employee</h2><p className="employee-muted">Create a time-limited invitation and assign the initial organization roles.</p>
          {canInvite ? <form onSubmit={createInvitation} className="employee-invite-form"><label>Full name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Employee full name" /></label><label>Email address<input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" /></label><fieldset><legend>Initial roles</legend>{roles.map((role) => <label className="employee-role-option" key={role.id}><input type="checkbox" checked={selectedRoles.includes(role.id)} onChange={(event) => setSelectedRoles((current) => event.target.checked ? [...current, role.id] : current.filter((id) => id !== role.id))} /><span><strong>{role.name}</strong><small>{role.description || role.permissions.length + " permissions"}</small></span></label>)}{roles.length === 0 && <p className="employee-muted">No roles are configured for this organization yet.</p>}</fieldset><button className="employee-primary" type="submit" disabled={busy || !name.trim() || !email.trim() || selectedRoles.length === 0}>{busy ? "Working…" : "Create invitation"}</button></form> : <p className="employee-permission-note">Your account does not currently have the employee invitation permission.</p>}
        </section>
      </div>
      {canManageRoles && <section className="employee-panel employee-role-management">
        <span className="employee-eyebrow">ACCESS DESIGN</span><h2>Create a custom role</h2>
        <p className="employee-muted">Choose the exact permissions this role needs. The built-in owner role cannot be recreated or overwritten here.</p>
        <form className="employee-invite-form" onSubmit={createRole}>
          <label>Role name<input required maxLength={80} value={newRoleName} onChange={event => setNewRoleName(event.target.value)} placeholder="e.g. Stock supervisor" /></label>
          <label>Description<input maxLength={240} value={newRoleDescription} onChange={event => setNewRoleDescription(event.target.value)} placeholder="What this role is responsible for" /></label>
          <fieldset><legend>Permissions ({newRolePermissions.length} selected)</legend>
            <div className="employee-permission-grid">{permissionOptions.map(option => <label className="employee-role-option" key={option.code}>
              <input type="checkbox" checked={newRolePermissions.includes(option.code)} onChange={event => setNewRolePermissions(current => event.target.checked ? [...current, option.code] : current.filter(code => code !== option.code))} />
              <span><strong>{option.code}</strong><small>{option.description}</small></span>
            </label>)}</div>
          </fieldset>
          <button className="employee-primary" type="submit" disabled={busy || newRoleName.trim().length < 2 || newRolePermissions.length === 0}>{busy ? "Working…" : "Create custom role"}</button>
        </form>
      </section>}
      {canInvite && <section className="employee-panel employee-branch-access">
        <div className="employee-panel-heading"><div><span className="employee-eyebrow">BRANCH ACCESS</span><h2>Add existing employee</h2></div></div>
        <p className="employee-muted">Grant this branch to an employee who already has an active membership in the organization. Their existing organization roles remain unchanged.</p>
        <div className="employee-directory-tools">
          <span>{availableEmployees.length} available in this result</span>
          <input value={availableSearch} onChange={event => setAvailableSearch(event.target.value)} placeholder="Search organization employees…" aria-label="Search employees without branch access" />
        </div>
        {loadingAvailable && availableEmployees.length === 0 ? <p className="employee-muted">Loading employees…</p> : availableEmployees.length === 0 ? <p className="employee-empty">No active organization employees are available to add to this branch.</p> : <div className="employee-branch-access-list">
          {availableEmployees.map(employee => <div className="employee-branch-access-row" key={employee.membershipId}>
            <div><strong>{employee.displayName}</strong><small>{employee.email}</small><small>{employee.roles.length ? employee.roles.join(", ") : "No organization roles"} · {employee.otherBranchCount} other active branch assignments</small></div>
            <button type="button" className="employee-primary" disabled={busy} onClick={() => void changeBranchAccess(employee.membershipId, "add")}>Grant access</button>
          </div>)}
          {availableHasMore && <div className="employee-load-more"><button type="button" onClick={() => void loadMoreAvailableEmployees()} disabled={loadingAvailable}>{loadingAvailable ? "Loading…" : "Load more employees"}</button></div>}
        </div>}
      </section>}
      <section className="employee-panel employee-invitations">
        <div className="employee-panel-heading"><div><span className="employee-eyebrow">ACCESS REQUESTS</span><h2>Invitations <span>{invitations.filter((item) => item.status === "pending").length} pending</span></h2></div></div>
        {invitations.length === 0 ? <p className="employee-empty">No invitations have been created for this branch.</p> : <div className="employee-table-wrap"><table><thead><tr><th>Invitee</th><th>Roles</th><th>Expires</th><th>Status</th><th /></tr></thead><tbody>{invitations.map((invitation) => <tr key={invitation.id}><td><strong>{invitation.displayName}</strong><small>{invitation.email}</small></td><td>{invitation.roles.map((role) => role.name).join(", ")}</td><td>{new Date(invitation.expiresAt).toLocaleString()}</td><td><span className={`employee-status employee-status-${invitation.status}`}>{invitation.status}</span></td><td>{canInvite && invitation.status === "pending" && <button type="button" className="employee-danger-link" disabled={busy} onClick={() => void revokeInvitation(invitation.id)}>Revoke</button>}</td></tr>)}</tbody></table></div>}
      </section>
      <p className="employee-footnote">Role changes, branch access changes and invitation actions are permission-checked by the server and recorded in the organization audit trail. Email delivery and email ownership verification are not yet connected.</p>
    </main>
  );
}
