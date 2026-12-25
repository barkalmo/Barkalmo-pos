import { FinanceLedger } from "@/components/finance/finance-ledger";

export default async function FinancePage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <FinanceLedger organizationSlug={slug} branchId={branchId} />;
}
