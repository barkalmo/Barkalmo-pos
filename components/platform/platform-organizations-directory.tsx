"use client";

import { useCallback, useEffect, useState } from "react";

type Organization = {
  id: string;
  name: string;
  slug: string;
  status: "ACTIVE" | "INACTIVE" | "ARCHIVED";
  createdAt: string;
  _count: { branches: number; memberships: number; products: number };
};

type DirectoryResponse = {
  organizations: Organization[];
  page: number;
  total: number;
  totalPages: number;
};

export function PlatformOrganizationsDirectory() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DirectoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (query.trim()) params.set("q", query.trim());
      const response = await fetch(`/api/platform/organizations?${params.toString()}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load organisations.");
      setData(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load organisations.");
    } finally {
      setLoading(false);
    }
  }, [page, query]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function updateQuery(value: string) {
    setQuery(value);
    setPage(1);
    setLoading(true);
  }

  return (
    <section className="platform-directory">
      <div className="platform-directory-heading">
        <div><span className="platform-kicker">CUSTOMER WORKSPACES</span><h2>Organisations</h2><p>Search and review organisation status and high-level workspace counts.</p></div>
        <label className="platform-directory-search">
          <span className="sr-only">Search organisations</span>
          <input value={query} onChange={(event) => updateQuery(event.target.value)} placeholder="Search name or slug…" maxLength={100} />
        </label>
      </div>
      {error ? <div className="platform-message platform-error" role="alert">{error}</div> : null}
      <div className="platform-directory-table-wrap">
        <table className="platform-directory-table">
          <thead><tr><th>Organisation</th><th>Status</th><th>Branches</th><th>Members</th><th>Products</th><th>Created</th><th>Workspace</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7}>Loading organisations…</td></tr> : null}
            {!loading && data?.organizations.length === 0 ? <tr><td colSpan={6}>No organisations match this search.</td></tr> : null}
            {!loading && data?.organizations.map((organization) => (
              <tr key={organization.id}>
                <td><strong>{organization.name}</strong><small>{organization.slug}</small></td>
                <td><span className={`platform-status platform-status-${organization.status.toLowerCase()}`}>{organization.status.toLowerCase()}</span></td>
                <td>{organization._count.branches}</td>
                <td>{organization._count.memberships}</td>
                <td>{organization._count.products}</td>
                <td><time dateTime={organization.createdAt}>{new Date(organization.createdAt).toLocaleDateString()}</time></td>
                <td><a href={`/organizations/${encodeURIComponent(organization.slug)}/admin`}>Open workspace ↗</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="platform-directory-footer">
        <span>{data ? `Showing ${data.organizations.length ? (data.page - 1) * 20 + 1 : 0}–${Math.min(data.page * 20, data.total)} of ${data.total}` : " "}</span>
        <div><button type="button" disabled={loading || page <= 1} onClick={() => { setLoading(true); setPage((current) => Math.max(1, current - 1)); }}>Previous</button><span>Page {data?.page ?? page} of {data?.totalPages ?? 1}</span><button type="button" disabled={loading || !data || page >= data.totalPages} onClick={() => { setLoading(true); setPage((current) => current + 1); }}>Next</button></div>
      </div>
    </section>
  );
}
