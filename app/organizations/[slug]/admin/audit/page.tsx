import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function OrganizationAuditPage({ params }: { params: Promise<{ slug: string }> }) {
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
  if (!hasPermission(permissions, "audit.read")) notFound();

  const events = await prisma.auditEvent.findMany({
    where: { organizationId: organization.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true, action: true, entityType: true, entityId: true, metadata: true, createdAt: true,
      actor: { select: { displayName: true, email: true } },
    },
  });

  return (
    <main className="org-admin">
      <header className="org-admin-topbar">
        <Link className="org-admin-brand" href="/"><span className="org-admin-mark">b.</span><span>barkalmo<small>CLOUD POS</small></span></Link>
        <span className="org-admin-user">{session.user.displayName}</span>
      </header>
      <div className="org-admin-content">
        <div className="org-admin-breadcrumb"><Link href={`/organizations/${slug}/admin`}>ORGANISATION ADMINISTRATION</Link> / AUDIT HISTORY</div>
        <section className="org-admin-hero">
          <div><span className="org-admin-eyebrow">SECURITY & ACCOUNTABILITY</span><h1>Audit history</h1><p>{organization.name} · Latest organisation events visible to your audit permission.</p></div>
          <div className="org-admin-hero-mark" aria-hidden="true">b.</div>
        </section>
        <section className="org-admin-section">
          <div className="org-admin-section-heading"><div><span className="org-admin-eyebrow">EVENT REGISTER</span><h2>Recent events</h2><p>Showing the latest {events.length} recorded events, newest first.</p></div></div>
          <div className="org-admin-audit org-admin-audit-full">
            {events.map(event => (
              <article key={event.id}>
                <span className="org-admin-audit-dot" />
                <div className="org-admin-audit-detail">
                  <strong>{event.action.replace(/\./g, " ")}</strong>
                  <small>{event.actor?.displayName ?? "System"}{event.actor?.email ? ` · ${event.actor.email}` : ""}</small>
                  <small>{event.entityType}{event.entityId ? ` · ${event.entityId}` : ""}</small>
                  {event.metadata ? <details><summary>Event metadata</summary><pre>{JSON.stringify(event.metadata, null, 2)}</pre></details> : null}
                </div>
                <time dateTime={event.createdAt.toISOString()}>{event.createdAt.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
              </article>
            ))}
            {events.length === 0 ? <p className="org-admin-empty">No audit events have been recorded for this organisation yet.</p> : null}
          </div>
        </section>
      </div>
    </main>
  );
}
