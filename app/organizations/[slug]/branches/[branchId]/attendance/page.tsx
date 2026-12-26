import { AttendanceManagement } from "@/components/employees/attendance-management";

export default async function AttendancePage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <AttendanceManagement organizationSlug={slug} branchId={branchId} />;
}
