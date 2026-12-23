import { ProductAdmin } from "@/components/products/product-admin";

export default async function ProductsPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <ProductAdmin organizationSlug={slug} branchId={branchId} />;
}
