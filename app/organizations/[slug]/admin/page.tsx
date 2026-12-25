import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const services = [
  { label: "Point of sale", path: "checkout", permission: "sales.create", description: "Open checkout for an assigned branch." },
  { label: "Products", path: "products", permission: "products.read", description: "Manage the organisation catalogue." },
  { label: "Inventory", path: "inventory", permission: "inventory.read", description: "Review stock, counts and transfers." },
  { label: "Sales", path: "sales", permission: "sales.read", description: "Review receipts and completed sales." },
  { label: "Employees", path: "employees", permission: "employees.read", description: "Review staff and role assignments." },
  { label: "Human resources", path: "hr", permission: "leave.read", description: "Manage leave policies, requests and balances." },
  { label: "Payroll", path: "payroll", permission: "payroll.read", description: "Configure employee pay and run payroll." },
  { label: "Accounting", path: "accounting", permission: "accounting.read", description: "Manage accounts and balanced journals." },
  { label: "Devices", path: "devices", permission: "devices.read", description: "Register and manage branch terminals." },
  { label: "Purchasing", path: "purchasing", permission: "purchasing.read", description: "Review suppliers and purchase orders." },
  { label: "Customers", path: "customers", permission: "customers.read", description: "View customer records and loyalty." },
  { label: "Promotions", path: "promotions", permission: "promotions.manage", description: "Manage offers and discount rules." },
  { label: "Online orders", path: "online-orders", permission: "online_orders.read", description: "Process customer order requests." },
  { label: "Cashout", path: "cashout", permission: "sales.read", description: "Review cashier shift activity." },
] as const;

export default async function OrganizationAdminPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await getCurrentSession();
  if (!session) redirect("/sign-in");

  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const organization = await prisma.organization.findFirst({
    where: { slug, status: "ACTIVE" },
    select: { id: true, name: true, slug: true, status: true },
  });
  if (!organization) notFound();

  const membership = platformAdmin ? null : await prisma.membership.findFirst({
    where: {
      organizationId: organization.id,
      userId: session.user.id,
      status: "ACTIVE",
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    include: {
      branches: { where: { branch: { status: "ACTIVE" } }, include: { branch: { select: { id: true, name: true, code: true } } } },
      roles: {
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: { select: { code: true } } },
              },
            },
          },
        },
      },
    },
  });
  if (!membership && !platformAdmin) notFound();

  const invalidRole = membership?.roles.some(({ role }) => role.organizationId !== organization.id) ?? false;
  if (invalidRole) notFound();

  const permissions = platformAdmin ? ["*"] : (membership?.roles.flatMap(({ role }) =>
    role.permissions.map(({ permission }) => permission.code),
  ) ?? []);
  const canAdminister =
    hasPermission(permissions, "organization.read") ||
    hasPermission(permissions, "organization.manage") ||
    hasPermission(permissions, "branches.read") ||
    hasPermission(permissions, "branches.manage") ||
    hasPermission(permissions, "employees.manage") ||
    hasPermission(permissions, "employees.invite") ||
    hasPermission(permissions, "employees.roles.assign") ||
    hasPermission(permissions, "audit.read");
  if (!canAdminister) notFound();

  const assignedBranches = membership?.branches.map(({ branch }) => branch) ?? [];
  const canReadBranches = hasPermission(permissions, "branches.read") || hasPermission(permissions, "branches.manage");
  const canReadEmployees = hasPermission(permissions, "employees.read") || hasPermission(permissions, "employees.manage");
  const canReadProducts = hasPermission(permissions, "products.read");
  const canReadSales = hasPermission(permissions, "sales.read");
  const [allBranchCount, employeeCount, productCount, saleCount, branches, recentActivity] = await Promise.all([
    canReadBranches ? prisma.branch.count({ where: { organizationId: organization.id, status: "ACTIVE" } }) : Promise.resolve(null),
    canReadEmployees ? prisma.membership.count({
      where: {
        organizationId: organization.id, status: "ACTIVE", startsAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    }) : Promise.resolve(null),
    canReadProducts ? prisma.product.count({ where: { organizationId: organization.id, status: "ACTIVE" } }) : Promise.resolve(null),
    canReadSales ? prisma.sale.count({ where: { branch: { organizationId: organization.id }, status: "COMPLETED" } }) : Promise.resolve(null),
    prisma.branch.findMany({
      where: {
        organizationId: organization.id,
        status: "ACTIVE",
        ...(canReadBranches ? {} : { id: { in: assignedBranches.map((branch) => branch.id) } }),
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, code: true },
    }),
    hasPermission(permissions, "audit.read")
      ? prisma.auditEvent.findMany({
          where: { organizationId: organization.id },
          orderBy: { createdAt: "desc" },
          take: 6,
          select: {
            id: true, action: true, entityType: true, createdAt: true,
            actor: { select: { displayName: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const branchCount = allBranchCount ?? assignedBranches.length;
  const defaultBranch = assignedBranches[0] ?? branches[0];
  const visibleServices = services.filter(({ permission }) => hasPermission(permissions, permission));

  return (
    <main className="org-admin">
      <header className="org-admin-topbar">
        <Link className="org-admin-brand" href="/"><span className="org-admin-mark">b.</span><span>barkalmo<small>CLOUD POS</small></span></Link>
        <div className="org-admin-top-actions">
          <span className="org-admin-user">{session.user.displayName}</span>
        </div>
      </header>

      <div className="org-admin-content">
        <div className="org-admin-breadcrumb">ORGANISATION / ADMINISTRATION</div>
        <section className="org-admin-hero">
          <div>
            <span className="org-admin-eyebrow">{platformAdmin ? "PLATFORM SUPERADMIN · ORGANISATION VIEW" : "ORGANISATION ADMINISTRATOR"}</span>
            <h1>{organization.name}</h1>
            <p>{platformAdmin ? "You have platform-wide access to this organisation, every active branch and its available operational workspaces." : "Manage your organisation, review access and open the operational workspaces available to your role."}</p>
            <span className="org-admin-status"><i /> Active organisation</span>
          </div>
          <div className="org-admin-hero-mark" aria-hidden="true">b.</div>
        </section>

        <section className="org-admin-stats" aria-label="Organisation summary">
          <article><span>ACTIVE BRANCHES</span><strong>{branchCount}</strong><small>Across this organisation</small></article>
          <article><span>ACTIVE MEMBERS</span><strong>{employeeCount ?? "—"}</strong><small>{canReadEmployees ? "Current organisation memberships" : "Employee permission required"}</small></article>
          <article><span>PRODUCTS</span><strong>{productCount ?? "—"}</strong><small>{canReadProducts ? "Active catalogue records" : "Product permission required"}</small></article>
          <article><span>COMPLETED SALES</span><strong>{saleCount ?? "—"}</strong><small>{canReadSales ? "All branches combined" : "Sales permission required"}</small></article>
        </section>

        <section className="org-admin-section">
          <div className="org-admin-section-heading">
            <div><span className="org-admin-eyebrow">ORGANISATION STRUCTURE</span><h2>Branches</h2><p>Active branches visible to your membership.</p></div>
            <div className="org-admin-heading-actions"><span className="org-admin-count">{branches.length} VISIBLE</span>{hasPermission(permissions, "branches.read") || hasPermission(permissions, "branches.manage") ? <Link className="org-admin-manage-link" href={`/organizations/${slug}/admin/branches`}>Manage branches ↗</Link> : null}</div>
          </div>
          <div className="org-admin-branch-grid">
            {branches.map((branch) => (
              <article className="org-admin-branch" key={branch.id}>
                <span className="org-admin-branch-icon">{branch.name.slice(0, 1).toUpperCase()}</span>
                <div><strong>{branch.name}</strong><small>{branch.code}</small></div>
                <span className="org-admin-active">ACTIVE</span>
                <div className="org-admin-branch-workspaces">
                  {visibleServices.map((service) => (
                    <Link href={`/organizations/${slug}/branches/${branch.id}/${service.path}`} key={service.path}>{service.label} ↗</Link>
                  ))}
                </div>
              </article>
            ))}
            {branches.length === 0 ? <p className="org-admin-empty">No active branches are assigned to this membership yet.</p> : null}
          </div>
          {!hasPermission(permissions, "branches.manage") ? (
            <p className="org-admin-note">Branch creation and configuration require the Branches management permission.</p>
          ) : (
            <p className="org-admin-note">Branch creation and name updates are available in the dedicated branch administration workspace.</p>
          )}
        </section>

        {hasPermission(permissions, "organization.read") || hasPermission(permissions, "organization.manage") ? <section className="org-admin-section"><div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">CONFIGURATION</span><h2>Organisation profile</h2><p>Manage the organisation name and workspace identity.</p></div><Link className="org-admin-manage-link" href={`/organizations/${slug}/admin/settings`}>Open settings ↗</Link></div></section> : null}

        {hasPermission(permissions, "employees.read") || hasPermission(permissions, "employees.manage") || hasPermission(permissions, "employees.invite") || hasPermission(permissions, "employees.roles.assign") ? (
          <section className="org-admin-section">
            <div className="org-admin-section-heading">
              <div><span className="org-admin-eyebrow">PEOPLE & ACCESS</span><h2>Team and roles</h2><p>Review organisation memberships, branch access and role permission sets.</p></div>
              <Link className="org-admin-manage-link" href={`/organizations/${slug}/admin/team`}>Open team administration ↗</Link>
            </div>
          </section>
        ) : null}

        <section className="org-admin-section">
          <div className="org-admin-section-heading">
            <div><span className="org-admin-eyebrow">YOUR ACCESS</span><h2>Operational workspaces</h2><p>Only services allowed by your organisation role are shown.</p></div>
            <span className="org-admin-count">{visibleServices.length} AVAILABLE</span>
          </div>
          <div className="org-admin-service-grid">
            {visibleServices.map((service) => (
              <Link className="org-admin-service" href={defaultBranch ? `/organizations/${slug}/branches/${defaultBranch.id}/${service.path}` : "#"} key={service.path} aria-disabled={!defaultBranch}>
                <span>{service.label.slice(0, 1)}</span><strong>{service.label}</strong><small>{service.description}</small><b>Open workspace ↗</b>
              </Link>
            ))}
            {visibleServices.length === 0 ? <p className="org-admin-empty">No operational permissions are assigned to this membership.</p> : null}
          </div>
          {!defaultBranch ? <p className="org-admin-note">Your account has no active branch assignment. An organisation administrator must assign branch access before operational screens can open.</p> : null}
        </section>

        {hasPermission(permissions, "audit.read") ? (
          <section className="org-admin-section">
            <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">ACCOUNTABILITY</span><h2>Recent organisation activity</h2><p>Latest recorded events available to your audit permission.</p></div><Link className="org-admin-manage-link" href={`/organizations/${slug}/admin/audit`}>View audit history ↗</Link></div>
            <div className="org-admin-audit">
              {recentActivity.map((event) => (
                <article key={event.id}><span className="org-admin-audit-dot" /><div><strong>{event.action.replace(/\./g, " ")}</strong><small>{event.actor?.displayName ?? "System"} · {event.entityType}</small></div><time dateTime={event.createdAt.toISOString()}>{event.createdAt.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time></article>
              ))}
              {recentActivity.length === 0 ? <p className="org-admin-empty">No organisation activity has been recorded yet.</p> : null}
            </div>
          </section>
        ) : null}

        <footer className="org-admin-footer"><span>barkalmo. · Organisation workspace</span>{platformAdmin ? <Link href="/platform">Return to platform administration ↗</Link> : <span>Organisation access is separate from platform administration.</span>}</footer>
      </div>
    </main>
  );
}
