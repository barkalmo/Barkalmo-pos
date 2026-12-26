import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; operationId: string }> },
) {
  const { slug, branchId, operationId } = await params;
  if (!/^[A-Za-z0-9_-]{12,100}$/.test(operationId)) {
    return NextResponse.json({ error: "Invalid offline operation ID." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.create")) {
      return NextResponse.json({ error: "Sales permission required to reconcile an offline cash draft." }, { status: 403 });
    }
    const operation = await prisma.offlineOperation.findFirst({
      where: {
        operationId, organizationId: actor.organizationId, branchId: actor.branchId,
        kind: "SALE_DRAFT", status: { in: ["PENDING", "CONFLICT"] },
      },
      select: { operationId: true, payload: true, status: true, conflictReason: true, receivedAt: true },
    });
    if (!operation) return NextResponse.json({ error: "Offline cash draft is unavailable, already reconciled or belongs to another branch." }, { status: 404 });
    const payload = operation.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return NextResponse.json({ error: "This offline operation has an invalid payload." }, { status: 409 });
    const draft = payload as Record<string, unknown>;
    if (draft.paymentMethod !== "CASH" || !Array.isArray(draft.lines) || draft.lines.length < 1 || draft.lines.length > 100) {
      return NextResponse.json({ error: "This offline operation is not a supported cash sale draft." }, { status: 409 });
    }
    return NextResponse.json({
      operation: {
        operationId: operation.operationId, status: operation.status,
        conflictReason: operation.conflictReason, receivedAt: operation.receivedAt,
        payload: { lines: draft.lines, paymentMethod: draft.paymentMethod },
      },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load the offline cash draft." }, { status: 500 });
  }
}
