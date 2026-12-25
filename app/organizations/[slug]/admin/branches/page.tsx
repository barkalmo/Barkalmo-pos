import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";
import { BranchAdministration } from "@/components/organization-admin/branch-administration";

export const dynamic = "force-dynamic";

export default async function OrganizationBranchesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await getCurrentSession();
  if (!session) redirect("/sign-in");
  const organization = await prisma.organization.findFirst({ where: { slug, status: "ACTIVE" }, select: { id: true, name: true } });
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
  if (!hasPermission(permissions, "branches.read") && !hasPermission(permissions, "branches.manage")) notFound();

  return (
    <main className="org-admin">
      <header className="org-admin-topbar">
        <Link className="org-admin-brand" href="/"><span className="org-admin-mark">b.</span><span>barkalmo<small>CLOUD POS</small></span></Link>
        <span className="org-admin-user">{session.user.displayName}</span>
      </header>
      <div className="org-admin-content">
        <div className="org-admin-breadcrumb"><Link href={`/organizations/${slug}/admin`}>ORGANISATION ADMINISTRATION</Link> / BRANCHES</div>
        <section className="org-admin-hero">
          <div><span className="org-admin-eyebrow">ORGANISATION STRUCTURE</span><h1>Branch administration</h1><p>{organization.name} · Create branches and maintain their names.</p></div>
          <div className="org-admin-hero-mark" aria-hidden="true">b.</div>
        </section>
        <section className="org-admin-section">
          <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">BRANCH DIRECTORY</span><h2>Branches</h2><p>Branch records are scoped to this organisation.</p></div></div>
          <BranchAdministration organizationSlug={slug} />
        </section>
        <p className="org-admin-note">Creating a branch also grants the creating administrator access to that branch. Renaming a branch does not change its branch code or historical transactions.</p>
      </div>
    </main>
  );
}
