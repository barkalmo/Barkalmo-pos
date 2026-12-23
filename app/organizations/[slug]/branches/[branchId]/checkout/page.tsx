import { PosCheckout } from "@/components/pos/pos-checkout";

export default async function CheckoutPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  return <PosCheckout organizationSlug={slug} branchId={branchId} />;
}
