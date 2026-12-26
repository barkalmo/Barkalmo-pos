import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.create")) return NextResponse.json({ error: "POS permission required." }, { status: 403 });
    const configuration = await prisma.branchOfflineConfiguration.findUnique({
      where: { organizationId_branchId: { organizationId: actor.organizationId, branchId: actor.branchId } },
      select: { enabled: true, storageMode: true, branchServerUrl: true },
    });
    return NextResponse.json({
      scope: { organizationId: actor.organizationId, branchId: actor.branchId },
      configuration: configuration ?? { enabled: false, storageMode: "DEVICE", branchServerUrl: null },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load POS offline bootstrap." }, { status: 500 });
  }
}
