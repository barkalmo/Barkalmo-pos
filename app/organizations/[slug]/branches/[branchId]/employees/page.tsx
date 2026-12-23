import { EmployeeAdmin } from "@/components/employees/employee-admin";

export default async function EmployeeAdministrationPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <EmployeeAdmin organizationSlug={slug} branchId={branchId} />;
}
