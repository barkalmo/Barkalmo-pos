import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ slug: string; branchId: string }> };
const REVIEWABLE = ["PENDING", "CONFLICT"] as const;

export async function GET(_request: NextRequest, { params }: RouteContext) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.manage")) {
      return NextResponse.json({ error: "Branch device-management permission required." }, { status: 403 });
    }
    const operations = await prisma.offlineOperation.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, status: { in: [...REVIEWABLE] } },
      orderBy: [{ receivedAt: "asc" }, { operationId: "asc" }],
      take: 100,
      select: {
        operationId: true, deviceId: true, kind: true, payload: true, status: true,
        conflictReason: true, receivedAt: true,
      },
    });
    return NextResponse.json({ operations }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load the branch offline review inbox." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "A review action is required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const operationId = typeof input.operationId === "string" ? input.operationId : "";
  const action = input.action;
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (!/^[A-Za-z0-9_-]{12,100}$/.test(operationId) ||
      (action !== "FLAG_CONFLICT" && action !== "REJECT") ||
      (action === "FLAG_CONFLICT" && reason.length < 3) ||
      (action === "REJECT" && reason.length < 3)) {
    return NextResponse.json({ error: "Provide a valid operation, review action and reason (at least 3 characters)." }, { status: 400 });
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.manage")) {
      return NextResponse.json({ error: "Branch device-management permission required." }, { status: 403 });
    }
    const result = await prisma.$transaction(async tx => {
      const updated = await tx.offlineOperation.updateMany({
        where: {
          operationId, organizationId: actor.organizationId, branchId: actor.branchId,
          status: { in: [...REVIEWABLE] },
        },
        data: action === "REJECT"
          ? { status: "REJECTED", conflictReason: reason, processedAt: new Date() }
          : { status: "CONFLICT", conflictReason: reason },
      });
      if (updated.count !== 1) return false;
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: action === "REJECT" ? "offline.operation.rejected" : "offline.operation.flagged_for_review",
          entityType: "OfflineOperation", entityId: operationId,
          metadata: { operationId, reviewReason: reason, operationAction: action },
        },
      });
      return true;
    });
    if (!result) return NextResponse.json({ error: "The operation is no longer awaiting review or does not belong to this branch." }, { status: 409 });
    return NextResponse.json({ operationId, status: action === "REJECT" ? "REJECTED" : "CONFLICT" });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to update the offline operation review status." }, { status: 500 });
  }
}
