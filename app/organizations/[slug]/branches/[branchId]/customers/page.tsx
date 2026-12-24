import { Customers } from "@/components/customers/customers";

export default async function CustomersPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return <Customers organizationSlug={slug} branchId={branchId} />;
}
