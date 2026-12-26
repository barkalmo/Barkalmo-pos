import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import { PlatformOrganizationsDirectory } from "@/components/platform/platform-organizations-directory";

export const dynamic = "force-dynamic";

export default async function PlatformAdminPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return (
      <main className="platform-applications">
        <span className="platform-kicker">BARKALMO PLATFORM OPERATIONS</span>
        <h1>Platform access restricted</h1>
        <p>This area is available only to accounts with an active platform-administrator grant.</p>
        <Link href="/">Return to workspace</Link>
      </main>
    );
  }

  const [organizations, activeOrganizations, inactiveOrganizations, pendingApplications] = await Promise.all([
    prisma.organization.count(),
    prisma.organization.count({ where: { status: "ACTIVE" } }),
    prisma.organization.count({ where: { status: { not: "ACTIVE" } } }),
    prisma.organizationApplication.count({ where: { status: "PENDING" } }),
  ]);

  return (
    <main className="platform-applications">
      <header className="platform-applications-header">
        <div>
          <span className="platform-kicker">BARKALMO PLATFORM OPERATIONS</span>
          <h1>Platform administration</h1>
          <p>Monitor organisation workspaces and platform onboarding from one protected area.</p>
        </div>
        <div className="platform-heading-actions"><Link className="platform-manage-link" href="/platform/warehouses">Warehouse operations ↗</Link><Link className="platform-manage-link" href="/platform/organizations">All organisations ↗</Link><Link className="platform-manage-link" href="/platform/organizations/applications">Review applications ↗</Link><Link className="platform-manage-link" href="/platform/security">Security & sessions ↗</Link><Link className="platform-manage-link" href="/platform/operations">Operations & health ↗</Link><Link className="platform-manage-link" href="/platform/billing">Subscriptions & billing ↗</Link><Link className="platform-manage-link" href="/platform/payment-providers">Payment providers ↗</Link></div>
      </header>
      <section className="platform-applications-details" aria-label="Platform summary">
        <div><small>ALL ORGANISATIONS</small><strong>{organizations}</strong></div>
        <div><small>ACTIVE</small><strong>{activeOrganizations}</strong></div>
        <div><small>INACTIVE</small><strong>{inactiveOrganizations}</strong></div>
        <div><small>APPLICATIONS PENDING</small><strong>{pendingApplications}</strong></div>
      </section>
      <PlatformOrganizationsDirectory />
      <p className="platform-boundary">Platform administration is separate from organisation-owner access. This workspace is read-only for organisation records; it does not create, elevate or revoke platform-admin grants.</p>
    </main>
  );
}
