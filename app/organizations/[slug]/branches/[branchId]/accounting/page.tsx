import { ConsolidatedOperations } from "@/components/operations/consolidated-operations";

export default async function AccountingPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <ConsolidatedOperations organizationSlug={slug} branchId={branchId} module="accounting" />;
}
