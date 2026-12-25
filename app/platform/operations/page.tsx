import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function PlatformOperationsPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return <main className="platform-applications"><h1>Platform access restricted</h1><p>Active platform-administrator access is required.</p><Link href="/">Return to workspace</Link></main>;
  }

  let databaseStatus = "Unavailable";
  let migrationCount = 0;
  let organizationCount = 0;
  let branchCount = 0;
  let checkedAt = new Date().toISOString();
  try {
    const [migrationRows, organizations, branches] = await Promise.all([
      prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL`,
      prisma.organization.count(),
      prisma.branch.count(),
    ]);
    migrationCount = Number(migrationRows[0]?.count ?? 0);
    organizationCount = organizations;
    branchCount = branches;
    databaseStatus = "Connected";
    checkedAt = new Date().toISOString();
  } catch {
    databaseStatus = "Connection check failed";
  }

  return (
    <main className="platform-applications">
      <header className="platform-applications-header">
        <div>
          <Link href="/platform">← Platform overview</Link>
          <span className="platform-kicker">PLATFORM RELIABILITY</span>
          <h1>Operations and health</h1>
          <p>Live application/database connectivity and deployment recovery guidance.</p>
        </div>
        <div className="platform-heading-actions">
          <Link className="platform-manage-link" href="/api/health" target="_blank">Health endpoint ↗</Link>
          <Link className="platform-manage-link" href="/platform/security">Security & sessions ↗</Link>
        </div>
      </header>

      <section className="platform-applications-details" aria-label="System health">
        <div><small>APPLICATION</small><strong>Running</strong></div>
        <div><small>DATABASE</small><strong>{databaseStatus}</strong></div>
        <div><small>APPLIED MIGRATIONS</small><strong>{migrationCount}</strong></div>
        <div><small>ORGANISATIONS / BRANCHES</small><strong>{organizationCount} / {branchCount}</strong></div>
      </section>

      <section className="platform-operations-panel">
        <div>
          <span className="platform-kicker">CHECK RESULT</span>
          <h2>{databaseStatus === "Connected" ? "Core data service reachable" : "Database health needs attention"}</h2>
          <p>Last checked: {checkedAt}</p>
        </div>
        <div className="platform-operations-status">{databaseStatus}</div>
      </section>

      <section className="platform-operations-panel">
        <div>
          <span className="platform-kicker">BACKUP AND RECOVERY</span>
          <h2>Hosting-level recovery controls</h2>
          <p>Database backups and point-in-time recovery are managed by the hosting provider, not by the POS application. Open the database&apos;s Recovery page in the hosting dashboard to check eligibility, create exports, or start a restore. Always restore to a separate database, validate it, then switch the application connection only after verification.</p>
          <p className="platform-operations-warning">A successful health check is not proof that a backup exists or can be restored. Record a successful restore drill before treating disaster recovery as verified.</p>
        </div>
      </section>
    </main>
  );
}
