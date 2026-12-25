import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function OrganizationTeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const session = await getCurrentSession();
  if (!session) redirect("/sign-in");

  const organization = await prisma.organization.findFirst({
    where: { slug, status: "ACTIVE" },
    select: { id: true, name: true },
  });
  if (!organization) notFound();

  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const actorMembership = platformAdmin ? null : await prisma.membership.findFirst({
    where: {
      organizationId: organization.id,
      userId: session.user.id,
      status: "ACTIVE",
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    include: {
      branches: { where: { branch: { status: "ACTIVE" } }, select: { branchId: true } },
      roles: {
        include: {
          role: {
            include: {
              permissions: { include: { permission: { select: { code: true } } } },
            },
          },
        },
      },
    },
  });
  if (!actorMembership && !platformAdmin) notFound();
  if (actorMembership?.roles.some(({ role }) => role.organizationId !== organization.id)) notFound();

  const permissions = platformAdmin ? ["*"] : (actorMembership?.roles.flatMap(({ role }) =>
    role.permissions.map(({ permission }) => permission.code),
  ) ?? []);
  const canReadEmployees = hasPermission(permissions, "employees.read") || hasPermission(permissions, "employees.manage");
  const canReadAllBranches = hasPermission(permissions, "branches.read") || hasPermission(permissions, "branches.manage");
  const canViewRoles = hasPermission(permissions, "employees.roles.assign") || hasPermission(permissions, "employees.invite");
  if (!canReadEmployees && !canViewRoles) notFound();

  const assignedBranchIds = actorMembership?.branches.map(({ branchId }) => branchId) ?? [];
  const visibleBranches = await prisma.branch.findMany({
    where: {
      organizationId: organization.id,
      status: "ACTIVE",
      ...(canReadAllBranches ? {} : { id: { in: assignedBranchIds } }),
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true },
  });
  const visibleBranchIds = visibleBranches.map((branch) => branch.id);

  const rawPage = query.page ?? "1";
  const parsedPage = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 100000) : 1;
  const search = (query.q ?? "").trim().slice(0, 100);
  const membershipWhere = {
    organizationId: organization.id,
    branches: { some: { branchId: { in: visibleBranchIds }, branch: { status: "ACTIVE" as const } } },
    ...(search ? {
      user: {
        OR: [
          { displayName: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ],
      },
    } : {}),
  };

  const [memberships, total, roles] = await Promise.all([
    canReadEmployees && visibleBranchIds.length > 0
      ? prisma.membership.findMany({
          where: membershipWhere,
          orderBy: [{ user: { displayName: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          select: {
            id: true,
            status: true,
            startsAt: true,
            expiresAt: true,
            user: { select: { id: true, displayName: true, email: true, status: true } },
            branches: {
              where: { branchId: { in: visibleBranchIds }, branch: { status: "ACTIVE" } },
              select: { branch: { select: { id: true, name: true, code: true } } },
            },
            roles: {
              where: { role: { organizationId: organization.id } },
              select: { role: { select: { id: true, name: true, key: true } } },
            },
          },
        })
      : Promise.resolve([]),
    canReadEmployees && visibleBranchIds.length > 0
      ? prisma.membership.count({ where: membershipWhere })
      : Promise.resolve(0),
    canViewRoles
      ? prisma.role.findMany({
          where: { organizationId: organization.id },
          orderBy: [{ isDefault: "desc" }, { name: "asc" }],
          select: {
            id: true, key: true, name: true, description: true, isDefault: true,
            permissions: {
              orderBy: { permission: { code: "asc" } },
              select: { permission: { select: { code: true, description: true } } },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canOpenBranchRoster = hasPermission(permissions, "employees.read");
  const canInvite = hasPermission(permissions, "employees.invite");
  const canAssignRoles = hasPermission(permissions, "employees.roles.assign");

  return (
    <main className="org-admin">
      <header className="org-admin-topbar">
        <Link className="org-admin-brand" href="/"><span className="org-admin-mark">b.</span><span>barkalmo<small>CLOUD POS</small></span></Link>
        <span className="org-admin-user">{session.user.displayName}</span>
      </header>
      <div className="org-admin-content">
        <div className="org-admin-breadcrumb"><Link href={`/organizations/${slug}/admin`}>ORGANISATION ADMINISTRATION</Link> / TEAM & ROLES</div>
        <section className="org-admin-hero">
          <div>
            <span className="org-admin-eyebrow">{platformAdmin ? "PLATFORM SUPERADMIN · ORGANISATION TEAM" : "PEOPLE & ACCESS CONTROL"}</span>
            <h1>Team administration</h1>
            <p>{organization.name} · {platformAdmin ? "Platform-wide access to all employee memberships, branches and role definitions." : "Review employee memberships, branch access and organisation role definitions."}</p>
          </div>
          <div className="org-admin-hero-mark" aria-hidden="true">b.</div>
        </section>

        <section className="org-admin-stats" aria-label="Team summary">
          <article><span>VISIBLE TEAM MEMBERS</span><strong>{total}</strong><small>Within your permitted branch scope</small></article>
          <article><span>VISIBLE BRANCHES</span><strong>{visibleBranches.length}</strong><small>Active branches available to your membership</small></article>
          <article><span>ORGANISATION ROLES</span><strong>{roles.length}</strong><small>{canViewRoles ? "Role definitions available to your permissions" : "Role access permission required"}</small></article>
          <article><span>ACCESS CONTROLS</span><strong>{[canOpenBranchRoster, canInvite, canAssignRoles].filter(Boolean).length}</strong><small>Employee capabilities granted to your role</small></article>
        </section>

        {canReadEmployees ? (
          <section className="org-admin-section">
            <div className="org-admin-section-heading">
              <div><span className="org-admin-eyebrow">EMPLOYEE DIRECTORY</span><h2>Organisation team</h2><p>Memberships are limited to branches you can access. Inactive memberships remain visible for review.</p></div>
            </div>
            <form className="org-admin-team-search" method="get">
              <input name="q" defaultValue={search} maxLength={100} placeholder="Search employee name or email" aria-label="Search employees" />
              <button type="submit">Search team</button>
              {search ? <Link href={`/organizations/${slug}/admin/team`}>Clear</Link> : null}
            </form>
            <div className="org-admin-team-table-wrap">
              <table className="org-admin-team-table">
                <thead><tr><th>Employee</th><th>Membership</th><th>Branch access</th><th>Assigned roles</th><th>Management</th></tr></thead>
                <tbody>
                  {memberships.map((membership) => (
                    <tr key={membership.id}>
                      <td><strong>{membership.user.displayName}</strong><small>{membership.user.email}</small></td>
                      <td><span className={membership.status === "ACTIVE" && membership.user.status === "ACTIVE" ? "org-admin-active" : "org-admin-count"}>{membership.status === "ACTIVE" && membership.user.status === "ACTIVE" ? "ACTIVE" : "INACTIVE"}</span><small>Since {membership.startsAt.toLocaleDateString()}</small>{membership.expiresAt ? <small>Expires {membership.expiresAt.toLocaleDateString()}</small> : null}</td>
                      <td>{membership.branches.map(({ branch }) => <span className="org-admin-team-chip" key={branch.id}>{branch.name} <small>{branch.code}</small></span>)}</td>
                      <td>{membership.roles.length ? membership.roles.map(({ role }) => <span className="org-admin-team-chip" key={role.id}>{role.name}</span>) : <span className="org-admin-empty-inline">No roles assigned</span>}</td>
                      <td>{canOpenBranchRoster ? membership.branches.map(({ branch }) => <Link className="org-admin-manage-link org-admin-team-action" key={branch.id} href={`/organizations/${slug}/branches/${branch.id}/employees`}>Open staff workspace ↗</Link>) : <span className="org-admin-empty-inline">Roster access not granted</span>}</td>
                    </tr>
                  ))}
                  {memberships.length === 0 ? <tr><td colSpan={5}><p className="org-admin-empty">No employee memberships match this search within your branch access.</p></td></tr> : null}
                </tbody>
              </table>
            </div>
            <div className="org-admin-team-pagination">
              <span>Page {page} of {pageCount} · {total} memberships</span>
              <div>
                {page > 1 ? <Link href={`/organizations/${slug}/admin/team?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(page - 1) })}`}>← Previous</Link> : null}
                {page < pageCount ? <Link href={`/organizations/${slug}/admin/team?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(page + 1) })}`}>Next →</Link> : null}
              </div>
            </div>
          </section>
        ) : null}

        {canViewRoles ? (
          <section className="org-admin-section">
            <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">ROLE CATALOGUE</span><h2>Organisation roles</h2><p>Role definitions and permission grants. Role changes are performed from a branch staff workspace and are audit logged.</p></div></div>
            <div className="org-admin-role-grid">
              {roles.map((role) => (
                <article className="org-admin-role-card" key={role.id}>
                  <div><strong>{role.name}</strong>{role.isDefault ? <span className="org-admin-team-chip">Default role</span> : null}</div>
                  <small>{role.key}</small>
                  <p>{role.description || "No role description supplied."}</p>
                  <span className="org-admin-role-permission-count">{role.permissions.length} permission grants</span>
                  <details><summary>View permission codes</summary><ul>{role.permissions.map(({ permission }) => <li key={permission.code}><code>{permission.code}</code><small>{permission.description}</small></li>)}</ul></details>
                </article>
              ))}
              {roles.length === 0 ? <p className="org-admin-empty">No organisation roles are available to this account.</p> : null}
            </div>
          </section>
        ) : null}

        <section className="org-admin-section">
          <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">BRANCH STAFF WORKSPACES</span><h2>Manage team access</h2><p>Use an assigned branch roster to invite employees, assign existing roles or remove role assignments.</p></div></div>
          <div className="org-admin-branch-grid">
            {visibleBranches.map((branch) => (
              <article className="org-admin-branch" key={branch.id}>
                <span className="org-admin-branch-icon">{branch.name.slice(0, 1).toUpperCase()}</span>
                <div><strong>{branch.name}</strong><small>{branch.code}</small></div>
                {canOpenBranchRoster ? <Link href={`/organizations/${slug}/branches/${branch.id}/employees`}>Open employee workspace ↗</Link> : <span className="org-admin-empty-inline">Employee read permission required</span>}
              </article>
            ))}
            {visibleBranches.length === 0 ? <p className="org-admin-empty">No active branches are assigned to this account.</p> : null}
          </div>
          {!canInvite && !canAssignRoles ? <p className="org-admin-note">Inviting employees and changing role assignments require employees.invite or employees.roles.assign permission. This page does not grant or modify permissions.</p> : null}
        </section>
      </div>
    </main>
  );
}
