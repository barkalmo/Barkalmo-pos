import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
function fail(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process HR request" }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "leave.read") && !hasPermission(actor.permissions, "leave.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const [policies, requests] = await Promise.all([
      prisma.leavePolicy.findMany({ where: { organizationId: actor.organizationId, active: true }, orderBy: { leaveType: "asc" } }),
      prisma.leaveRequest.findMany({ where: { organizationId: actor.organizationId, branchId: actor.branchId, status: "APPROVED" }, select: { membershipId: true, leaveType: true, startDate: true, endDate: true } }),
    ]);
    return NextResponse.json({
      policies: policies.map(p => ({ ...p, annualDays: p.annualDays.toString(), carryoverDays: p.carryoverDays.toString() })),
      approved: requests.map(r => ({ ...r, startDate: r.startDate.toISOString().slice(0,10), endDate: r.endDate.toISOString().slice(0,10) })),
      canManage: hasPermission(actor.permissions, "leave.manage"),
    });
  } catch (error) { return fail(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "leave.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const leaveType = typeof body.leaveType === "string" ? body.leaveType.trim().toUpperCase() : "";
    const annualDays = typeof body.annualDays === "string" ? body.annualDays : "";
    const carryoverDays = typeof body.carryoverDays === "string" ? body.carryoverDays : "0";
    if (!/^[A-Z_]{2,40}$/.test(leaveType) || !/^\d{1,3}(\.\d{1,2})?$/.test(annualDays) || !/^\d{1,3}(\.\d{1,2})?$/.test(carryoverDays) || Number(annualDays) <= 0 || Number(carryoverDays) > Number(annualDays)) {
      return NextResponse.json({ error: "Provide a leave type, positive annual entitlement and carryover not greater than entitlement." }, { status: 400 });
    }
    const policy = await prisma.leavePolicy.upsert({
      where: { organizationId_leaveType: { organizationId: actor.organizationId, leaveType } },
      create: { organizationId: actor.organizationId, leaveType, annualDays, carryoverDays, paid: body.paid !== false, active: true },
      update: { annualDays, carryoverDays, paid: body.paid !== false, active: true },
    });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "leave.policy.saved", entityType: "LeavePolicy", entityId: policy.id, metadata: { leaveType, annualDays, carryoverDays, paid: policy.paid } } });
    return NextResponse.json({ policy: { ...policy, annualDays: policy.annualDays.toString(), carryoverDays: policy.carryoverDays.toString() } }, { status: 201 });
  } catch (error) { return fail(error); }
}
