import { redirect } from "next/navigation";
import Link from "next/link";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { PlatformBilling } from "@/components/platform/platform-billing";

export const dynamic = "force-dynamic";

export default async function PlatformBillingPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return <main className="platform-applications"><h1>Platform access restricted</h1><p>Active platform-administrator access is required.</p><Link href="/">Return to workspace</Link></main>;
  }
  return <PlatformBilling />;
}
