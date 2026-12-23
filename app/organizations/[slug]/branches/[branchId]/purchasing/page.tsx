import { Purchasing } from "@/components/purchasing/purchasing";

export default async function PurchasingPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <Purchasing organizationSlug={slug} branchId={branchId} />;
}
