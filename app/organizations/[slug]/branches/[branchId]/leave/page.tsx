import { LeaveManagement } from "@/components/employees/leave-management";

export default async function LeaveManagementPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <LeaveManagement organizationSlug={slug} branchId={branchId} />;
}
