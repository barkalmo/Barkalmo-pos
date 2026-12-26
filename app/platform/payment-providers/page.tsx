import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { PlatformPaymentProviders } from "@/components/platform/platform-payment-providers";

export const dynamic = "force-dynamic";

export default async function PlatformPaymentSettingsPage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof PlatformAdminError && error.status === 401) redirect("/sign-in");
    return (
      <main className="platform-applications">
        <h1>Platform access restricted</h1>
        <p>Active platform-administrator access is required.</p>
        <Link href="/">Return to workspace</Link>
      </main>
    );
  }

  return (
    <main className="platform-applications">
      <header className="platform-applications-header">
        <div>
          <Link href="/platform">← Platform overview</Link>
          <span className="platform-kicker">PLATFORM CONFIGURATION</span>
          <h1>Payment provider availability</h1>
          <p>Control which payment providers organisations may configure and use.</p>
        </div>
      </header>
      <PlatformPaymentProviders />
    </main>
  );
}
