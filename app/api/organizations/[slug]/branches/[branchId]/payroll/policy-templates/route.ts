import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const BASES = ["FIXED_MONTHLY", "DAILY", "HOURLY"];
const TREATMENTS = ["PAID", "UNPAID"];

function fail(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process employee pay policy templates." }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.read") && !hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    const templates = await prisma.employeePayPolicyTemplate.findMany({
      where: { organizationId: actor.organizationId, active: true },
      orderBy: { categoryName: "asc" },
    });
    return NextResponse.json({ templates: templates.map(item => ({
      id: item.id, categoryKey: item.categoryKey, categoryName: item.categoryName,
      payBasis: item.payBasis, restDayPayTreatment: item.restDayPayTreatment,
      restDayPaidHours: item.restDayPaidHours.toString(),
    })) });
  } catch (error) { return fail(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    const categoryName = typeof body.categoryName === "string" ? body.categoryName.trim() : "";
    const categoryKey = typeof body.categoryKey === "string" ? body.categoryKey.trim().toUpperCase() : "";
    const payBasis = typeof body.payBasis === "string" ? body.payBasis : "FIXED_MONTHLY";
    const restDayPayTreatment = typeof body.restDayPayTreatment === "string" ? body.restDayPayTreatment : "UNPAID";
    const paidHours = Number(body.restDayPaidHours ?? 8);
    if (!categoryName || categoryName.length > 100 || !/^[A-Z0-9_-]{2,40}$/.test(categoryKey) || !BASES.includes(payBasis) || !TREATMENTS.includes(restDayPayTreatment) || !Number.isFinite(paidHours) || paidHours < 0 || paidHours > 24) {
      return NextResponse.json({ error: "Provide a category name, unique category code, valid pay basis and rest-day policy." }, { status: 400 });
    }
    const saved = await prisma.employeePayPolicyTemplate.create({
      data: {
        organizationId: actor.organizationId, categoryKey, categoryName, payBasis,
        restDayPayTreatment, restDayPaidHours: new Prisma.Decimal(paidHours),
        createdById: actor.userId, updatedById: actor.userId,
      },
    });
    await prisma.auditEvent.create({ data: {
      organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
      action: "payroll.policy_template.created", entityType: "EmployeePayPolicyTemplate", entityId: saved.id,
      metadata: { categoryKey, categoryName, payBasis, restDayPayTreatment, restDayPaidHours: paidHours },
    } });
    return NextResponse.json({ template: { id: saved.id, categoryKey, categoryName, payBasis, restDayPayTreatment, restDayPaidHours: saved.restDayPaidHours.toString() } }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "A template already uses this category code." }, { status: 409 });
    return fail(error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    const id = typeof body.id === "string" ? body.id : "";
    const categoryName = typeof body.categoryName === "string" ? body.categoryName.trim() : "";
    const payBasis = typeof body.payBasis === "string" ? body.payBasis : "";
    const restDayPayTreatment = typeof body.restDayPayTreatment === "string" ? body.restDayPayTreatment : "";
    const paidHours = Number(body.restDayPaidHours);
    if (!id || !categoryName || categoryName.length > 100 || !BASES.includes(payBasis) || !TREATMENTS.includes(restDayPayTreatment) || !Number.isFinite(paidHours) || paidHours < 0 || paidHours > 24) return NextResponse.json({ error: "Provide valid template details." }, { status: 400 });
    const current = await prisma.employeePayPolicyTemplate.findFirst({ where: { id, organizationId: actor.organizationId, active: true } });
    if (!current) return NextResponse.json({ error: "Policy template not found." }, { status: 404 });
    const saved = await prisma.employeePayPolicyTemplate.update({ where: { id }, data: { categoryName, payBasis, restDayPayTreatment, restDayPaidHours: new Prisma.Decimal(paidHours), updatedById: actor.userId } });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "payroll.policy_template.updated", entityType: "EmployeePayPolicyTemplate", entityId: id, metadata: { categoryName, payBasis, restDayPayTreatment, restDayPaidHours: paidHours } } });
    return NextResponse.json({ template: { id: saved.id, categoryKey: saved.categoryKey, categoryName: saved.categoryName, payBasis: saved.payBasis, restDayPayTreatment: saved.restDayPayTreatment, restDayPaidHours: saved.restDayPaidHours.toString() } });
  } catch (error) { return fail(error); }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return NextResponse.json({ error: "Template ID is required." }, { status: 400 });
    const current = await prisma.employeePayPolicyTemplate.findFirst({ where: { id, organizationId: actor.organizationId, active: true } });
    if (!current) return NextResponse.json({ error: "Policy template not found." }, { status: 404 });
    await prisma.employeePayPolicyTemplate.update({ where: { id }, data: { active: false, updatedById: actor.userId } });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "payroll.policy_template.archived", entityType: "EmployeePayPolicyTemplate", entityId: id, metadata: { categoryKey: current.categoryKey, categoryName: current.categoryName } } });
    return NextResponse.json({ success: true });
  } catch (error) { return fail(error); }
}
