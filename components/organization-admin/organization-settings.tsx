"use client";

import { useCallback, useEffect, useState } from "react";

type Profile = { id: string; name: string; slug: string; status: string; currencyCode: string; timeZone: string; createdAt: string; updatedAt: string };

export function OrganizationSettings({ organizationSlug }: { organizationSlug: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [currencyCode, setCurrencyCode] = useState("KES");
  const [timeZone, setTimeZone] = useState("Africa/Nairobi");
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint = `/api/organizations/${encodeURIComponent(organizationSlug)}/admin/settings`;

  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load organisation profile");
      setProfile(data.organization); setName(data.organization.name); setCurrencyCode(data.organization.currencyCode); setTimeZone(data.organization.timeZone); setCanManage(Boolean(data.canManage));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load organisation profile"); }
    finally { setLoading(false); }
  }, [endpoint]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function save() {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, currencyCode, timeZone }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save organisation profile");
      setProfile(data.organization); setName(data.organization.name); setCurrencyCode(data.organization.currencyCode); setTimeZone(data.organization.timeZone); setNotice("Organisation settings saved.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to save organisation profile"); }
    finally { setSaving(false); }
  }

  if (loading) return <p className="org-admin-empty">Loading organisation settings…</p>;
  return (
    <div className="org-admin-settings">
      {error ? <p className="org-admin-feedback org-admin-feedback-error" role="alert">{error}</p> : null}
      {notice ? <p className="org-admin-feedback org-admin-feedback-success" role="status">{notice}</p> : null}
      {profile ? (
        <>
          <div className="org-admin-setting-field">
            <label htmlFor="organisation-name">Organisation name</label>
            <input id="organisation-name" value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={120} disabled={!canManage} />
            <small>This name appears in the organisation administration workspace.</small>
          </div>
          <div className="org-admin-setting-field">
            <label htmlFor="organisation-currency">Reporting currency (ISO 4217)</label>
            <input id="organisation-currency" value={currencyCode} onChange={event => setCurrencyCode(event.target.value.toUpperCase())} minLength={3} maxLength={3} disabled={!canManage} />
            <small>Use a three-letter currency code, for example KES, USD or EUR. This changes display formatting, not historical transaction values or exchange rates.</small>
          </div>
          <div className="org-admin-setting-field">
            <label htmlFor="organisation-time-zone">Operating time zone</label>
            <input id="organisation-time-zone" value={timeZone} onChange={event => setTimeZone(event.target.value)} maxLength={80} disabled={!canManage} />
            <small>Enter an IANA time zone, for example Africa/Nairobi or Europe/London.</small>
          </div>
          <div className="org-admin-setting-field">
            <label htmlFor="organisation-address">Workspace address</label>
            <input id="organisation-address" value={profile.slug} disabled readOnly />
            <small>The workspace address is fixed to protect existing links and integrations.</small>
          </div>
          <div className="org-admin-setting-meta"><span>Status <strong>{profile.status}</strong></span><span>Created <strong>{new Date(profile.createdAt).toLocaleDateString()}</strong></span><span>Last updated <strong>{new Date(profile.updatedAt).toLocaleString()}</strong></span></div>
          {canManage ? <button type="button" className="org-admin-save-button" disabled={saving || name.trim().length < 2 || !/^[A-Z]{3}$/.test(currencyCode) || !timeZone.trim() || (name.trim() === profile.name && currencyCode === profile.currencyCode && timeZone.trim() === profile.timeZone)} onClick={() => void save()}>{saving ? "Saving…" : "Save organisation settings"}</button> : <p className="org-admin-note">You have read-only access. Organisation management permission is required to make changes.</p>}
        </>
      ) : null}
    </div>
  );
}
