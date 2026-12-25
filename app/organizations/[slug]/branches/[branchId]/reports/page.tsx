import { ReportsDashboard } from "@/components/reports/reports-dashboard";

export default async function ReportsPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <ReportsDashboard organizationSlug={slug} branchId={branchId} />;
}
