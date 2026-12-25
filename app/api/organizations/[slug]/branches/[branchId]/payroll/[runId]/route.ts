import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; runId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, runId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.approve")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const action = body.action;
    const paymentReference = typeof body.paymentReference === "string" ? body.paymentReference.trim() : "";
    const updated = await prisma.$transaction(async tx => {
      const run = await tx.payrollRun.findFirst({ where: { id: runId, organizationId: actor.organizationId, branchId: actor.branchId } });
      if (!run) throw new Error("PAYROLL_NOT_FOUND");
      if (action === "APPROVE" && run.status === "DRAFT") {
        return tx.payrollRun.update({ where: { id: run.id }, data: { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date() } });
      }
      if (action === "MARK_PAID" && run.status === "APPROVED" && paymentReference.length >= 3 && paymentReference.length <= 120) {
        const result = await tx.payrollRun.update({ where: { id: run.id }, data: { status: "PAID", paidById: actor.userId, paidAt: new Date(), paymentReference } });
        await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "payroll.run.paid", entityType: "PayrollRun", entityId: run.id, metadata: { paymentReference, totalNet: run.totalNet.toString() } } });
        return result;
      }
      throw new Error("PAYROLL_INVALID_TRANSITION");
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ run: { id: updated.id, status: updated.status, paidAt: updated.paidAt?.toISOString() ?? null, paymentReference: updated.paymentReference } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message === "PAYROLL_NOT_FOUND") return NextResponse.json({ error: "Payroll run not found" }, { status: 404 });
    if (error instanceof Error && error.message === "PAYROLL_INVALID_TRANSITION") return NextResponse.json({ error: "Invalid payroll status transition or payment reference." }, { status: 409 });
    return NextResponse.json({ error: "Unable to update payroll run" }, { status: 500 });
  }
}
