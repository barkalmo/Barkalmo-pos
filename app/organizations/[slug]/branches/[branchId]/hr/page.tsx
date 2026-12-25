import { ConsolidatedOperations } from "@/components/operations/consolidated-operations";

export default async function HrPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <ConsolidatedOperations organizationSlug={slug} branchId={branchId} module="hr" />;
}
