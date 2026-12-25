import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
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
        const paidAt = new Date();
        const result = await tx.payrollRun.update({ where: { id: run.id }, data: { status: "PAID", paidById: actor.userId, paidAt, paymentReference } });
        const [cash, salaries, deductions] = await Promise.all([
          tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "1000" } }, create: { organizationId: actor.organizationId, code: "1000", name: "Cash at bank", type: "ASSET" }, update: {} }),
          tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "6000" } }, create: { organizationId: actor.organizationId, code: "6000", name: "Salaries and wages", type: "EXPENSE" }, update: {} }),
          tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "2200" } }, create: { organizationId: actor.organizationId, code: "2200", name: "Payroll deductions payable", type: "LIABILITY" }, update: {} }),
        ]);
        const journalLines: { accountId: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[] = [
          { accountId: salaries.id, debit: run.totalGross, credit: new Prisma.Decimal(0) },
        ];
        if (run.totalDeductions.isPositive()) journalLines.push({ accountId: deductions.id, debit: new Prisma.Decimal(0), credit: run.totalDeductions });
        if (run.totalNet.isPositive()) journalLines.push({ accountId: cash.id, debit: new Prisma.Decimal(0), credit: run.totalNet });
        await tx.journalEntry.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, reference: `PAYROLL-${run.id}`,
          description: `Payroll payment for ${run.periodStart.toISOString().slice(0,7)}`, entryDate: new Date(paidAt.toISOString().slice(0,10)+"T00:00:00.000Z"),
          createdById: actor.userId, lines: { create: journalLines },
        } });
        if (run.totalNet.isPositive()) await tx.financeEntry.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, type: "EXPENSE", category: "Payroll",
          description: `Net payroll paid for ${run.periodStart.toISOString().slice(0,7)}`, amount: run.totalNet,
          paymentMethod: "BANK_TRANSFER", reference: paymentReference,
          entryDate: new Date(paidAt.toISOString().slice(0,10)+"T00:00:00.000Z"), createdById: actor.userId,
        } });
        await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "payroll.run.paid", entityType: "PayrollRun", entityId: run.id, metadata: { paymentReference, totalGross: run.totalGross.toString(), totalDeductions: run.totalDeductions.toString(), totalNet: run.totalNet.toString(), journalReference: `PAYROLL-${run.id}` } } });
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
