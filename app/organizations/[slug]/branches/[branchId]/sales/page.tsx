import { SalesWorkspace } from "@/components/sales/sales-workspace";

export default async function SalesPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <SalesWorkspace organizationSlug={slug} branchId={branchId} />;
}
