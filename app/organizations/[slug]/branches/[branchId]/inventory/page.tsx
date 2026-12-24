import { InventoryAdmin } from "@/components/inventory/inventory-admin";

export default async function InventoryPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <InventoryAdmin organizationSlug={slug} branchId={branchId} />;
}
