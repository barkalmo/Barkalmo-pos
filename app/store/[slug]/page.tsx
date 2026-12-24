import { OnlineStore } from "@/components/store/online-store";

export default async function StorePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <OnlineStore organizationSlug={slug} />;
}
