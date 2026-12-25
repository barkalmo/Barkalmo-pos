import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function PlatformWarehousesPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return <main className="platform-applications"><h1>Platform access restricted</h1><p>Active platform-administrator access is required.</p><Link href="/platform">Return to platform</Link></main>;
  }

  const organizations = await prisma.organization.findMany({
    where: { status: "ACTIVE" },
    take: 200,
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      slug: true,
      branches: {
        where: { status: "ACTIVE" },
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true },
      },
    },
  });

  return (
    <main className="platform-applications">
      <header className="platform-applications-header">
        <div>
          <Link href="/platform">← Platform overview</Link>
          <span className="platform-kicker">PLATFORM OPERATIONS</span>
          <h1>Warehouse operations</h1>
          <p>Choose an active organisation and branch to open its warehouse workspace.</p>
        </div>
      </header>
      <section className="platform-directory">
        {organizations.length === 0 ? <p>No active organisations are available.</p> : organizations.map((organization) => (
          <section key={organization.id} className="platform-warehouse-organization">
            <div><span className="platform-kicker">ORGANISATION</span><h2>{organization.name}</h2><small>{organization.slug}</small></div>
            {organization.branches.length === 0 ? <p>No active branches.</p> : (
              <div className="platform-warehouse-branches">
                {organization.branches.map((branch) => (
                  <div key={branch.id} className="platform-warehouse-branch">
                    <div><strong>{branch.name}</strong><small>{branch.code}</small></div>
                    <Link href={`/organizations/${encodeURIComponent(organization.slug)}/branches/${encodeURIComponent(branch.id)}/warehouses`}>Open warehouses ↗</Link>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </section>
      <p className="platform-boundary">Warehouse actions remain scoped to the selected organisation and branch and are recorded in the operational audit trail.</p>
    </main>
  );
}
