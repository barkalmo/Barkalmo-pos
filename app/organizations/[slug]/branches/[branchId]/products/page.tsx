import { ProductCatalogue } from "@/components/products/product-catalogue";

export default async function ProductsPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <ProductCatalogue organizationSlug={slug} branchId={branchId} />;
}
