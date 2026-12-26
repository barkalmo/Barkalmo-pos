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
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10) === value ? d : null;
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
    return NextResponse.json({ runs: runs.map(r => ({ id: r.id, periodStart: r.periodStart.toISOString().slice(0,10), periodEnd: r.periodEnd.toISOString().slice(0,10), status: r.status, currencyCode: r.currencyCode, totalGross: r.totalGross.toString(), totalDeductions: r.totalDeductions.toString(), totalNet: r.totalNet.toString(), paymentReference: r.paymentReference, lines: r.lines.map(l => ({ employee: l.membership.user.displayName, baseSalary: l.baseSalary.toString(), allowance: l.allowance.toString(), deductions: l.deductions.toString(), unpaidLeaveDays: l.unpaidLeaveDays.toString(), unpaidLeaveDeduction: l.unpaidLeaveDeduction.toString(), attendanceDays: l.attendanceDays.toString(), attendanceHours: l.attendanceHours.toString(), payBasis: l.payBasis, restDayPayTreatment: l.restDayPayTreatment, restDayDays: l.restDayDays.toString(), restDayHours: l.restDayHours.toString(), grossPay: l.grossPay.toString(), netPay: l.netPay.toString() })) })) });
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
    if (!periodStart || !periodEnd || periodEnd < periodStart || periodStart.getUTCDate() !== 1 || periodStart.getUTCFullYear() !== periodEnd.getUTCFullYear() || periodStart.getUTCMonth() !== periodEnd.getUTCMonth() || periodEnd.getUTCDate() !== new Date(Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth()+1, 0)).getUTCDate()) return NextResponse.json({ error: "Payroll runs must cover one complete calendar month." }, { status: 400 });
    const org = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { currencyCode: true } });
    const profiles = await prisma.employeePayProfile.findMany({
      where: { organizationId: actor.organizationId, active: true, effectiveFrom: { lte: periodStart }, membership: { status: "ACTIVE", branches: { some: { branchId: actor.branchId } } } },
      select: { membershipId: true, baseSalary: true, fixedAllowance: true, standardDeduction: true, currencyCode: true, payFrequency: true, payBasis: true, restDayPayTreatment: true, restDayPaidHours: true },
    });
    if (!profiles.length) return NextResponse.json({ error: "No active employee pay profiles exist for this branch and period." }, { status: 409 });
    const currencyCode = org?.currencyCode ?? "KES";
    if (profiles.some(p => p.currencyCode !== currencyCode || p.payFrequency !== "MONTHLY" || !["FIXED_MONTHLY", "DAILY", "HOURLY"].includes(p.payBasis))) return NextResponse.json({ error: "All included profiles must use the organisation currency, monthly frequency and a supported pay basis." }, { status: 409 });
    const unpaidTypes = await prisma.leavePolicy.findMany({ where: { organizationId: actor.organizationId, active: true, paid: false }, select: { leaveType: true } });
    const unpaidLeaveTypes = [...new Set(["UNPAID", ...unpaidTypes.map(x => x.leaveType)])];
    const unpaidRequests = await prisma.leaveRequest.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, status: "APPROVED", leaveType: { in: unpaidLeaveTypes }, membershipId: { in: profiles.map(p => p.membershipId) }, startDate: { lte: periodEnd }, endDate: { gte: periodStart } },
      select: { membershipId: true, startDate: true, endDate: true },
    });
    const daysInMonth = periodEnd.getUTCDate();
    const [attendance, paidHolidays, restSchedules] = await Promise.all([
      prisma.attendanceRecord.findMany({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, membershipId: { in: profiles.map(p => p.membershipId) }, workDate: { gte: periodStart, lte: periodEnd }, status: "PRESENT" },
        select: { membershipId: true, hoursWorked: true, workDate: true },
      }),
      prisma.publicHoliday.findMany({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, paid: true, holidayDate: { gte: periodStart, lte: periodEnd } },
        select: { holidayDate: true, appliesToAll: true, membershipIds: true, paidHours: true },
      }),
      prisma.restDaySchedule.findMany({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, membershipId: { in: profiles.map(p => p.membershipId) }, effectiveFrom: { lte: periodEnd }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: periodStart } }] },
        select: { membershipId: true, weekdays: true, effectiveFrom: true, effectiveTo: true },
      }),
    ]);
    const attendanceByMembership = new Map<string, { days: Set<number>; hours: Prisma.Decimal }>();
    for (const record of attendance) {
      const current = attendanceByMembership.get(record.membershipId) ?? { days: new Set<number>(), hours: new Prisma.Decimal(0) };
      current.days.add(record.workDate.getTime());
      current.hours = current.hours.plus(record.hoursWorked);
      attendanceByMembership.set(record.membershipId, current);
    }
    const unpaidDaysByMembership = new Map<string, Set<number>>();
    for (const request of unpaidRequests) {
      const from = request.startDate > periodStart ? request.startDate : periodStart;
      const to = request.endDate < periodEnd ? request.endDate : periodEnd;
      const days = unpaidDaysByMembership.get(request.membershipId) ?? new Set<number>();
      for (let cursor = from.getTime(); cursor <= to.getTime(); cursor += 86400000) days.add(cursor);
      unpaidDaysByMembership.set(request.membershipId, days);
    }
    const lines = profiles.map(p => {
      const unpaidLeaveDays = Math.min(daysInMonth, unpaidDaysByMembership.get(p.membershipId)?.size ?? 0);
      const recorded = attendanceByMembership.get(p.membershipId) ?? { days: new Set<number>(), hours: new Prisma.Decimal(0) };
      const employeeHolidays = paidHolidays.filter(h => h.appliesToAll || h.membershipIds.includes(p.membershipId)).filter(h => !recorded.days.has(h.holidayDate.getTime()));
      const paidHolidayDates = [...new Set(employeeHolidays.map(h => h.holidayDate.getTime()))];
      const paidHolidayDays = p.payBasis === "DAILY" ? paidHolidayDates.length : 0;
      const holidayHoursByDate = new Map<number, Prisma.Decimal>();
      for (const item of employeeHolidays) {
        const key = item.holidayDate.getTime();
        const current = holidayHoursByDate.get(key);
        if (!current || item.paidHours.greaterThan(current)) holidayHoursByDate.set(key, item.paidHours);
      }
      const paidHolidayHours = p.payBasis === "HOURLY"
        ? [...holidayHoursByDate.values()].reduce((sum, value) => sum.plus(value), new Prisma.Decimal(0))
        : new Prisma.Decimal(0);
      // Resolve rest days using the effective employee schedule for each date in the payroll period.
      const employeeSchedules = restSchedules.filter(s => s.membershipId === p.membershipId);
      const restDayDates = new Set<number>();
      for (let cursor = periodStart.getTime(); cursor <= periodEnd.getTime(); cursor += 86400000) {
        const date = new Date(cursor);
        const scheduled = employeeSchedules.some(s =>
          s.effectiveFrom.getTime() <= cursor &&
          (s.effectiveTo === null || s.effectiveTo.getTime() >= cursor) &&
          s.weekdays.includes(date.getUTCDay())
        );
        const isHoliday = employeeHolidays.some(h => h.holidayDate.getTime() === cursor);
        if (scheduled && !recorded.days.has(cursor) && !isHoliday) restDayDates.add(cursor);
      }
      const restDayDays = p.restDayPayTreatment === "PAID" ? new Prisma.Decimal(restDayDates.size) : new Prisma.Decimal(0);
      const restDayHours = p.restDayPayTreatment === "PAID" && p.payBasis === "HOURLY"
        ? p.restDayPaidHours.mul(restDayDates.size)
        : new Prisma.Decimal(0);
      const attendanceDays = new Prisma.Decimal(recorded.days.size + paidHolidayDays).plus(p.payBasis === "DAILY" ? restDayDays : 0);
      const attendanceHours = recorded.hours.plus(paidHolidayHours).plus(restDayHours);
      const grossPay = p.payBasis === "FIXED_MONTHLY"
        ? p.baseSalary.plus(p.fixedAllowance)
        : p.payBasis === "DAILY"
          ? p.baseSalary.mul(attendanceDays).plus(p.fixedAllowance)
          : p.baseSalary.mul(attendanceHours).plus(p.fixedAllowance);
      const availableAfterStandard = grossPay.minus(p.standardDeduction);
      const calculatedUnpaidDeduction = p.payBasis === "FIXED_MONTHLY" ? p.baseSalary.mul(unpaidLeaveDays).div(daysInMonth).toDecimalPlaces(2) : new Prisma.Decimal(0);
      const unpaidLeaveDeduction = calculatedUnpaidDeduction.greaterThan(availableAfterStandard) ? availableAfterStandard : calculatedUnpaidDeduction;
      const deductions = p.standardDeduction.plus(unpaidLeaveDeduction);
      return { organizationId: actor.organizationId, membershipId: p.membershipId, baseSalary: p.baseSalary, allowance: p.fixedAllowance, deductions: p.standardDeduction, unpaidLeaveDays, unpaidLeaveDeduction, attendanceDays, attendanceHours, payBasis: p.payBasis, restDayPayTreatment: p.restDayPayTreatment, restDayDays, restDayHours, grossPay, netPay: grossPay.minus(deductions) };
    });
    const totalGross = lines.reduce((sum,line)=>sum.plus(line.grossPay),new Prisma.Decimal(0));
    const totalDeductions = lines.reduce((sum,line)=>sum.plus(line.deductions).plus(line.unpaidLeaveDeduction),new Prisma.Decimal(0));
    const totalNet = lines.reduce((sum,line)=>sum.plus(line.netPay),new Prisma.Decimal(0));
    const run = await prisma.$transaction(async tx => {
      const created = await tx.payrollRun.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, periodStart, periodEnd, currencyCode,
        createdById: actor.userId, totalGross, totalDeductions, totalNet,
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
