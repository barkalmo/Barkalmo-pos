import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
function dateOnly(value: unknown) {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}
function fail(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process attendance" }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "payroll.read") && !hasPermission(actor.permissions, "payroll.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const from = dateOnly(request.nextUrl.searchParams.get("from"));
    const to = dateOnly(request.nextUrl.searchParams.get("to"));
    if (!from || !to || to < from || (to.getTime() - from.getTime()) / 86400000 > 93) return NextResponse.json({ error: "Provide a valid date range of up to 94 days." }, { status: 400 });
    const records = await prisma.attendanceRecord.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, workDate: { gte: from, lte: to } },
      include: { membership: { select: { user: { select: { displayName: true, email: true } } } } },
      orderBy: [{ workDate: "desc" }, { membership: { user: { displayName: "asc" } } }],
    });
    return NextResponse.json({ records: records.map(r => ({ id: r.id, membershipId: r.membershipId, employee: r.membership.user, workDate: r.workDate.toISOString().slice(0,10), status: r.status, clockIn: r.clockIn?.toISOString() ?? null, clockOut: r.clockOut?.toISOString() ?? null, hoursWorked: r.hoursWorked.toString(), note: r.note })) });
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
    const workDate = dateOnly(body.workDate);
    const status = body.status === "ABSENT" ? "ABSENT" : body.status === "PRESENT" ? "PRESENT" : null;
    const hours = typeof body.hoursWorked === "string" || typeof body.hoursWorked === "number" ? new Prisma.Decimal(body.hoursWorked) : new Prisma.Decimal(0);
    if (!membershipId || !workDate || !status || !hours.isFinite() || hours.isNegative() || hours.greaterThan(24) || (status === "PRESENT" && !hours.isPositive()) || (status === "ABSENT" && !hours.isZero())) return NextResponse.json({ error: "Provide an employee, valid work date, PRESENT/ABSENT status and valid hours." }, { status: 400 });
    const membership = await prisma.membership.findFirst({ where: { id: membershipId, organizationId: actor.organizationId, status: "ACTIVE", branches: { some: { branchId: actor.branchId } } }, select: { id: true } });
    if (!membership) return NextResponse.json({ error: "Active employee not found in this branch" }, { status: 404 });
    const weekday = workDate.getUTCDay();
    const [schedules, holidays, leave] = await Promise.all([
      prisma.restDaySchedule.findMany({ where: { organizationId: actor.organizationId, branchId: actor.branchId, membershipId, effectiveFrom: { lte: workDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: workDate } }] }, select: { weekdays: true } }),
      prisma.publicHoliday.findMany({ where: { organizationId: actor.organizationId, branchId: actor.branchId, holidayDate: workDate }, select: { id: true, name: true, paid: true, appliesToAll: true, membershipIds: true } }),
      prisma.leaveRequest.findFirst({ where: { organizationId: actor.organizationId, branchId: actor.branchId, membershipId, status: "APPROVED", startDate: { lte: workDate }, endDate: { gte: workDate } }, select: { id: true } }),
    ]);
    const restDay = schedules.some(s => s.weekdays.includes(weekday));
    const holiday = holidays.find(h => h.appliesToAll || h.membershipIds.includes(membershipId));
    if (restDay || holiday || leave) {
      const reason = restDay ? "SCHEDULED_REST_DAY" : holiday ? "PUBLIC_HOLIDAY" : "APPROVED_LEAVE";
      const offStatus = restDay ? "REST_DAY" : holiday ? "PUBLIC_HOLIDAY" : "LEAVE";
      const record = await prisma.$transaction(async tx => {
        const saved = await tx.attendanceRecord.upsert({
          where: { branchId_membershipId_workDate: { branchId: actor.branchId, membershipId, workDate } },
          create: { organizationId: actor.organizationId, branchId: actor.branchId, membershipId, workDate, status: offStatus, note: reason, recordedById: actor.userId },
          update: { status: offStatus, clockIn: null, clockOut: null, hoursWorked: 0, note: reason, recordedById: actor.userId },
        });
        await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "attendance.protected_day.applied", entityType: "AttendanceRecord", entityId: saved.id, metadata: { membershipId, workDate: workDate.toISOString(), reason, holidayId: holiday?.id ?? null, leaveId: leave?.id ?? null } } });
        return saved;
      });
      return NextResponse.json({ error: "Attendance is disabled for this employee on this date.", reason, recordId: record.id, holiday: holiday ? { name: holiday.name, paid: holiday.paid } : null }, { status: 409 });
    }
    const record = await prisma.attendanceRecord.upsert({
      where: { branchId_membershipId_workDate: { branchId: actor.branchId, membershipId, workDate } },
      create: { organizationId: actor.organizationId, branchId: actor.branchId, membershipId, workDate, status, hoursWorked: hours, note: typeof body.note === "string" ? body.note.slice(0,500) : null, recordedById: actor.userId },
      update: { status, hoursWorked: hours, note: typeof body.note === "string" ? body.note.slice(0,500) : null, recordedById: actor.userId },
    });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "attendance.record.saved", entityType: "AttendanceRecord", entityId: record.id, metadata: { membershipId, workDate: workDate.toISOString(), status, hoursWorked: hours.toString() } } });
    return NextResponse.json({ record: { id: record.id, membershipId, workDate: record.workDate.toISOString().slice(0,10), status: record.status, hoursWorked: record.hoursWorked.toString() } }, { status: 201 });
  } catch (error) { return fail(error); }
}
