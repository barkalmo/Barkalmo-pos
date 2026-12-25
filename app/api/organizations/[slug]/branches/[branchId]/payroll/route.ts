import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
function parseDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + "T00:00:00.000Z");
  return d.toISOString().slice(0,10) === value ? d : null;
}
function fail(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process payroll" }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.read") && !hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const runs = await prisma.payrollRun.findMany({ where: { organizationId: actor.organizationId, branchId: actor.branchId }, orderBy: { periodStart: "desc" }, take: 50, include: { lines: { include: { membership: { select: { user: { select: { displayName: true, email: true } } } } } } } });
    return NextResponse.json({ runs: runs.map(r => ({ id: r.id, periodStart: r.periodStart.toISOString().slice(0,10), periodEnd: r.periodEnd.toISOString().slice(0,10), status: r.status, currencyCode: r.currencyCode, totalGross: r.totalGross.toString(), totalDeductions: r.totalDeductions.toString(), totalNet: r.totalNet.toString(), paymentReference: r.paymentReference, lines: r.lines.map(l => ({ employee: l.membership.user.displayName, baseSalary: l.baseSalary.toString(), allowance: l.allowance.toString(), deductions: l.deductions.toString(), grossPay: l.grossPay.toString(), netPay: l.netPay.toString() })) })) });
  } catch (error) { return fail(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const periodStart = parseDate(body.periodStart), periodEnd = parseDate(body.periodEnd);
    if (!periodStart || !periodEnd || periodEnd < periodStart || (periodEnd.getTime()-periodStart.getTime())/86400000 > 366) return NextResponse.json({ error: "Provide a valid payroll period no longer than one year." }, { status: 400 });
    const org = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { currencyCode: true } });
    const profiles = await prisma.employeePayProfile.findMany({
      where: { organizationId: actor.organizationId, active: true, effectiveFrom: { lte: periodEnd }, membership: { status: "ACTIVE", branches: { some: { branchId: actor.branchId } } } },
      select: { membershipId: true, baseSalary: true, fixedAllowance: true, standardDeduction: true, currencyCode: true, payFrequency: true },
    });
    if (!profiles.length) return NextResponse.json({ error: "No active employee pay profiles exist for this branch and period." }, { status: 409 });
    const currencyCode = org?.currencyCode ?? "KES";
    if (profiles.some(p => p.currencyCode !== currencyCode || p.payFrequency !== "MONTHLY")) return NextResponse.json({ error: "All included profiles must use the organisation currency and monthly pay frequency." }, { status: 409 });
    const lines = profiles.map(p => {
      const grossPay = p.baseSalary.plus(p.fixedAllowance);
      return { organizationId: actor.organizationId, membershipId: p.membershipId, baseSalary: p.baseSalary, allowance: p.fixedAllowance, deductions: p.standardDeduction, grossPay, netPay: grossPay.minus(p.standardDeduction) };
    });
    const total = (key: "grossPay" | "deductions" | "netPay") => lines.reduce((sum, line) => sum.plus(line[key]), new Prisma.Decimal(0));
    const run = await prisma.$transaction(async tx => {
      const created = await tx.payrollRun.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, periodStart, periodEnd, currencyCode,
        createdById: actor.userId, totalGross: total("grossPay"), totalDeductions: total("deductions"), totalNet: total("netPay"),
        lines: { create: lines },
      }, select: { id: true, status: true, totalGross: true, totalDeductions: true, totalNet: true } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "payroll.run.created", entityType: "PayrollRun", entityId: created.id, metadata: { periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString(), employees: lines.length, totalNet: created.totalNet.toString() } } });
      return created;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ run: { ...run, totalGross: run.totalGross.toString(), totalDeductions: run.totalDeductions.toString(), totalNet: run.totalNet.toString() } }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "A payroll run already exists for this branch and period." }, { status: 409 });
    return fail(error);
  }
}
