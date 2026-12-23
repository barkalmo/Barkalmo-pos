import { redirect } from "next/navigation";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { OrganizationApplicationsAdmin } from "@/components/platform/organization-applications-admin";

export const dynamic = "force-dynamic";

export default async function PlatformOrganizationApplicationsPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return (
      <main className="platform-applications">
        <h1>Platform access restricted</h1>
        <p>This area is available only to authorised Barkalmo platform administrators.</p>
        <a href="/">Return to workspace</a>
      </main>
    );
  }
  return <OrganizationApplicationsAdmin />;
}
