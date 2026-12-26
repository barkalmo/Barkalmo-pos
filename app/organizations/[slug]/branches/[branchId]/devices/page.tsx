import Link from "next/link";
import { ConsolidatedOperations } from "@/components/operations/consolidated-operations";

export default async function DevicesPage({ params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  return (
    <>
      <div style={{ padding: "16px 24px 0" }}>
        <Link href={`/organizations/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}/offline-settings`}>
          Configure branch offline POS →
        </Link>
      </div>
      <ConsolidatedOperations organizationSlug={slug} branchId={branchId} module="devices" />
    </>
  );
}
