import { BranchOfflineSettings } from "@/components/offline/branch-offline-settings";

export default async function BranchOfflineSettingsPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <BranchOfflineSettings organizationSlug={slug} branchId={branchId} />;
}
