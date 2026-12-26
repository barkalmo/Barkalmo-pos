import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const money = (value: unknown) => typeof value === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(value) ? new Prisma.Decimal(value) : null;
function fail(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process payroll profile" }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.read") && !hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const profiles = await prisma.employeePayProfile.findMany({
      where: { organizationId: actor.organizationId, active: true, membership: { status: "ACTIVE", branches: { some: { branchId: actor.branchId } } } },
      include: { membership: { select: { id: true, user: { select: { displayName: true, email: true } } } } },
      orderBy: { membership: { user: { displayName: "asc" } } },
    });
    return NextResponse.json({ profiles: profiles.map(p => ({ id: p.id, membershipId: p.membershipId, employee: p.membership.user, baseSalary: p.baseSalary.toString(), fixedAllowance: p.fixedAllowance.toString(), standardDeduction: p.standardDeduction.toString(), currencyCode: p.currencyCode, effectiveFrom: p.effectiveFrom.toISOString().slice(0,10), payFrequency: p.payFrequency, payBasis: p.payBasis, restDayPayTreatment: p.restDayPayTreatment, restDayPaidHours: p.restDayPaidHours.toString(), employeeCategory: p.employeeCategory })) });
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
    const membershipId = typeof body.membershipId === "string" ? body.membershipId : "";
    const payBasis = body.payBasis === "DAILY" || body.payBasis === "HOURLY" ? body.payBasis : "FIXED_MONTHLY";
    const restDayPayTreatment = body.restDayPayTreatment === "PAID" ? "PAID" : "UNPAID";
    const employeeCategory = typeof body.employeeCategory === "string" && /^[A-Z0-9_-]{2,40}$/.test(body.employeeCategory.trim().toUpperCase()) ? body.employeeCategory.trim().toUpperCase() : "GENERAL";
    const restDayPaidHours = typeof body.restDayPaidHours === "string" || typeof body.restDayPaidHours === "number" ? Number(body.restDayPaidHours) : 8;
    const baseSalary = money(body.baseSalary), fixedAllowance = money(body.fixedAllowance ?? "0"), standardDeduction = money(body.standardDeduction ?? "0");
    const effectiveFromText = typeof body.effectiveFrom === "string" ? body.effectiveFrom : "";
    const effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(effectiveFromText) ? new Date(effectiveFromText + "T00:00:00.000Z") : null;
    if (!membershipId || !Number.isFinite(restDayPaidHours) || restDayPaidHours < 0 || restDayPaidHours > 24 || !baseSalary || !fixedAllowance || !standardDeduction || !baseSalary.isPositive() || fixedAllowance.isNegative() || standardDeduction.isNegative() || standardDeduction.greaterThan(baseSalary.plus(fixedAllowance)) || !effectiveFrom || effectiveFrom.toISOString().slice(0,10) !== effectiveFromText) {
      return NextResponse.json({ error: "Check the employee, salary, allowance, deduction and effective date." }, { status: 400 });
    }
    const membership = await prisma.membership.findFirst({ where: { id: membershipId, organizationId: actor.organizationId, status: "ACTIVE", branches: { some: { branchId: actor.branchId } } }, select: { id: true } });
    if (!membership) return NextResponse.json({ error: "Active employee not found in this branch" }, { status: 404 });
    const org = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { currencyCode: true } });
    const profile = await prisma.employeePayProfile.upsert({
      where: { organizationId_membershipId: { organizationId: actor.organizationId, membershipId } },
      create: { organizationId: actor.organizationId, membershipId, baseSalary, fixedAllowance, standardDeduction, currencyCode: org?.currencyCode ?? "KES", effectiveFrom, payBasis, restDayPayTreatment, restDayPaidHours: new Prisma.Decimal(restDayPaidHours), employeeCategory },
      update: { baseSalary, fixedAllowance, standardDeduction, currencyCode: org?.currencyCode ?? "KES", effectiveFrom, payBasis, restDayPayTreatment, restDayPaidHours: new Prisma.Decimal(restDayPaidHours), employeeCategory, active: true },
    });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "payroll.profile.saved", entityType: "EmployeePayProfile", entityId: profile.id, metadata: { membershipId, currencyCode: profile.currencyCode, payBasis, restDayPayTreatment, restDayPaidHours, employeeCategory } } });
    return NextResponse.json({ profile: { id: profile.id, membershipId, baseSalary: profile.baseSalary.toString(), fixedAllowance: profile.fixedAllowance.toString(), standardDeduction: profile.standardDeduction.toString(), currencyCode: profile.currencyCode, payBasis: profile.payBasis, restDayPayTreatment: profile.restDayPayTreatment, restDayPaidHours: profile.restDayPaidHours.toString(), employeeCategory: profile.employeeCategory } }, { status: 201 });
  } catch (error) { return fail(error); }
}
