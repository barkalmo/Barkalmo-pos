import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const leaveTypes = ["ANNUAL", "SICK", "UNPAID", "MATERNITY", "PATERNITY", "COMPASSIONATE", "OTHER"] as const;

function parseDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}
function fail(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process leave request" }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "leave.read") && !hasPermission(actor.permissions, "leave.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const requests = await prisma.leaveRequest.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId },
      orderBy: [{ status: "asc" }, { startDate: "asc" }, { createdAt: "desc" }],
      take: 250,
      include: { membership: { select: { user: { select: { displayName: true, email: true } } } } },
    });
    return NextResponse.json({ requests: requests.map(item => ({
      id: item.id, membershipId: item.membershipId, employee: item.membership.user,
      leaveType: item.leaveType, startDate: item.startDate.toISOString().slice(0, 10),
      endDate: item.endDate.toISOString().slice(0, 10), reason: item.reason,
      status: item.status, reviewNote: item.reviewNote, reviewedAt: item.reviewedAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
    })) });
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
    const membershipId = typeof body.membershipId === "string" ? body.membershipId : "";
    const leaveType = typeof body.leaveType === "string" ? body.leaveType : "";
    const startDate = parseDate(body.startDate);
    const endDate = parseDate(body.endDate);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!membershipId || !leaveTypes.includes(leaveType as typeof leaveTypes[number]) || !startDate || !endDate ||
        endDate < startDate || (endDate.getTime() - startDate.getTime()) / 86400000 > 365 || reason.length > 500) {
      return NextResponse.json({ error: "Provide an employee, valid leave type, date range (maximum 366 days) and a reason of at most 500 characters." }, { status: 400 });
    }
    const membership = await prisma.membership.findFirst({
      where: { id: membershipId, organizationId: actor.organizationId, status: "ACTIVE", branches: { some: { branchId: actor.branchId } } },
      select: { id: true },
    });
    if (!membership) return NextResponse.json({ error: "Employee is not active in this branch" }, { status: 404 });
    const created = await prisma.$transaction(async tx => {
      const item = await tx.leaveRequest.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, membershipId,
        leaveType, startDate, endDate, reason: reason || null, createdById: actor.userId,
      } });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "leave.request.created", entityType: "LeaveRequest", entityId: item.id,
        metadata: { membershipId, leaveType, startDate: startDate.toISOString(), endDate: endDate.toISOString() },
      } });
      return item;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ request: created }, { status: 201 });
  } catch (error) { return fail(error); }
}
