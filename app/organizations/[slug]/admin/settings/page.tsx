import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";
import { OrganizationSettings } from "@/components/organization-admin/organization-settings";
import { OrganizationPaymentSettings } from "@/components/organization-admin/organization-payment-settings";

export const dynamic = "force-dynamic";

export default async function OrganizationSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await getCurrentSession();
  if (!session) redirect("/sign-in");
  const organization = await prisma.organization.findFirst({ where: { slug, status: "ACTIVE" }, select: { id: true } });
  if (!organization) notFound();
  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const membership = platformAdmin ? null : await prisma.membership.findFirst({
    where: { organizationId: organization.id, userId: session.user.id, status: "ACTIVE", startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    include: {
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
  if (membership?.roles.some(({ role }) => role.organizationId !== organization.id)) notFound();
  const permissions = platformAdmin ? ["*"] : (membership?.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.code)) ?? []);
  if (!hasPermission(permissions, "organization.read") && !hasPermission(permissions, "organization.manage")) notFound();

  return (
    <main className="org-admin">
      <header className="org-admin-topbar">
        <Link className="org-admin-brand" href="/"><span className="org-admin-mark">b.</span><span>barkalmo<small>CLOUD POS</small></span></Link>
        <span className="org-admin-user">{session.user.displayName}</span>
      </header>
      <div className="org-admin-content">
        <div className="org-admin-breadcrumb"><Link href={`/organizations/${slug}/admin`}>ORGANISATION ADMINISTRATION</Link> / SETTINGS</div>
        <section className="org-admin-hero">
          <div><span className="org-admin-eyebrow">ORGANISATION CONFIGURATION</span><h1>Organisation settings</h1><p>Maintain your organisation profile and review its workspace identity.</p></div>
          <div className="org-admin-hero-mark" aria-hidden="true">b.</div>
        </section>
        <section className="org-admin-section">
          <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">PROFILE</span><h2>Organisation profile</h2><p>Changes are recorded in the organisation audit trail.</p></div></div>
          <OrganizationSettings organizationSlug={slug} />
        </section>
        <section className="org-admin-section">
          <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">PAYMENT METHODS</span><h2>Payment provider settings</h2><p>Configure organisation-owned merchant accounts and choose which providers are enabled.</p></div></div>
          <OrganizationPaymentSettings organizationSlug={slug} />
        </section>
      </div>
    </main>
  );
}
