import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { PlatformOrganizationsDirectory } from "@/components/platform/platform-organizations-directory";

export const dynamic = "force-dynamic";

export default async function PlatformOrganizationsPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return <main className="platform-applications"><h1>Platform access restricted</h1><p>Active platform-administrator access is required.</p><Link href="/">Return to workspace</Link></main>;
  }
  return <main className="platform-applications"><header className="platform-applications-header"><div><Link href="/platform">← Platform overview</Link><span className="platform-kicker">CUSTOMER WORKSPACES</span><h1>Organisations</h1><p>Search and review all organisation workspaces.</p></div></header><PlatformOrganizationsDirectory /></main>;
}
