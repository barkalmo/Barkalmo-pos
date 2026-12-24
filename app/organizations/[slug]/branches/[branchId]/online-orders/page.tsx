import { OnlineOrders } from "@/components/online-orders/online-orders";

export default async function OnlineOrdersPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <OnlineOrders organizationSlug={slug} branchId={branchId} />;
}
