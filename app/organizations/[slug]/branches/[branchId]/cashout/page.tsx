import { Cashout } from "@/components/cashout/cashout";

export default async function CashoutPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <Cashout organizationSlug={slug} branchId={branchId} />;
}
