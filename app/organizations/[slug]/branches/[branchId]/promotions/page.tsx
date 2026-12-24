import { Promotions } from "@/components/promotions/promotions";

export default async function PromotionsPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <Promotions organizationSlug={slug} branchId={branchId} />;
}
