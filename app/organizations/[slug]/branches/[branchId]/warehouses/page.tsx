import { WarehouseWorkspace } from "@/components/warehouses/warehouse-workspace";

export default async function WarehousesPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <WarehouseWorkspace organizationSlug={slug} branchId={branchId} />;
}
