import { ReportsWorkspace } from "@/components/reports/reports-workspace";

export default async function ReportsPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <ReportsWorkspace organizationSlug={slug} branchId={branchId} />;
}
