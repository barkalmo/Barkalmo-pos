import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { calculateCashVariance, calculateExpectedCash } from "@/lib/domain/cashout-calculation";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function originIsAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}
function amount(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
  const parsed = new Prisma.Decimal(value);
  return parsed.isFinite() && !parsed.isNegative() ? parsed : null;
}
function serialize(shift: any) {
  return {
    ...shift,
    openingFloat: shift.openingFloat.toString(),
    countedCash: shift.countedCash?.toString() ?? null,
    expectedCash: shift.expectedCash?.toString() ?? null,
    variance: shift.variance?.toString() ?? null,
    movements: shift.movements?.map((m: any) => ({ ...m, amount: m.amount.toString() })) ?? [],
    sales: undefined,
  };
}
function errorResponse(error: unknown, fallback: string) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "An open cashier shift already exists for this cashier and branch." }, { status: 409 });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Cashout changed while this request was being processed. Refresh and retry." }, { status: 409 });
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.read") && !hasPermission(actor.permissions, "sales.create") && !hasPermission(actor.permissions, "finance.read") && !hasPermission(actor.permissions, "finance.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const [shift, history] = await Promise.all([
      prisma.cashierShift.findFirst({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId, status: "OPEN" },
        include: { movements: { orderBy: { createdAt: "desc" }, take: 50 } },
      }),
      prisma.cashierShift.findMany({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId, status: "CLOSED" },
        orderBy: [{ closedAt: "desc" }, { id: "desc" }],
        take: 10,
        select: { id: true, openedAt: true, closedAt: true, openingFloat: true, countedCash: true, expectedCash: true, variance: true, closingNote: true },
      }),
    ]);
    const recentShifts = history.map(item => ({
      ...item,
      openingFloat: item.openingFloat.toString(),
      countedCash: item.countedCash?.toString() ?? null,
      expectedCash: item.expectedCash?.toString() ?? null,
      variance: item.variance?.toString() ?? null,
      openedAt: item.openedAt.toISOString(),
      closedAt: item.closedAt?.toISOString() ?? null,
    }));
    if (!shift) return NextResponse.json({ shift: null, totals: null, history: recentShifts });
    const payments = await prisma.payment.groupBy({
      by: ["method"],
      where: { sale: { cashierShiftId: shift.id, status: "COMPLETED" } },
      _sum: { amount: true },
    });
    const cashSales = payments.find((p) => p.method === "CASH")?._sum.amount ?? new Prisma.Decimal(0);
    const nonCash = payments.filter((p) => p.method !== "CASH").map((p) => ({ method: p.method, amount: (p._sum.amount ?? new Prisma.Decimal(0)).toString() }));
    const movementTotals = await prisma.cashMovement.groupBy({
      by: ["type"], where: { shiftId: shift.id }, _sum: { amount: true },
    });
    const paidIn = movementTotals.find((m) => m.type === "PAID_IN")?._sum.amount ?? new Prisma.Decimal(0);
    const paidOut = movementTotals.find((m) => m.type === "PAID_OUT")?._sum.amount ?? new Prisma.Decimal(0);
    const expectedCash = new Prisma.Decimal(calculateExpectedCash({
      openingFloat: shift.openingFloat.toString(), cashSales: cashSales.toString(),
      paidIn: paidIn.toString(), paidOut: paidOut.toString(),
    }));
    return NextResponse.json({
      shift: serialize(shift),
      totals: { cashSales: cashSales.toString(), nonCash, paidIn: paidIn.toString(), paidOut: paidOut.toString(), expectedCash: expectedCash.toString() },
      history: recentShifts,
    });
  } catch (error) { return errorResponse(error, "Unable to load cashier cashout"); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originIsAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const action = payload.action;
  if (!["open", "movement", "close"].includes(String(action))) return NextResponse.json({ error: "Unknown cashout action." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    const canManageFinance = hasPermission(actor.permissions, "finance.manage");
    const canOperateTill = hasPermission(actor.permissions, "sales.create") || canManageFinance;
    if (!canOperateTill) return NextResponse.json({ error: "Permission denied" }, { status: 403 });

    if (action === "open") {
      const openingFloat = amount(payload.openingFloat);
      const note = typeof payload.note === "string" ? payload.note.trim().slice(0, 300) : "";
      if (!openingFloat) return NextResponse.json({ error: "Enter a valid non-negative opening float." }, { status: 400 });
      const shift = await prisma.$transaction(async (tx) => {
        const created = await tx.cashierShift.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId,
          openedById: actor.userId, openingFloat, openingNote: note || null,
        } });
        await tx.auditEvent.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "cashier_shift.opened", entityType: "CashierShift", entityId: created.id,
          metadata: { openingFloat: openingFloat.toString() },
        } });
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return NextResponse.json({ shift: serialize(shift) }, { status: 201 });
    }

    const shift = await prisma.cashierShift.findFirst({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId, status: "OPEN" },
      select: { id: true, openingFloat: true },
    });
    if (!shift) return NextResponse.json({ error: "Open a cashier shift before recording cash movements or closing cashout." }, { status: 409 });

    if (action === "movement") {
      const type = payload.type;
      const value = amount(payload.amount);
      const reason = typeof payload.reason === "string" ? payload.reason.trim() : "";
      const reference = typeof payload.reference === "string" ? payload.reference.trim().slice(0, 120) : "";
      if ((type !== "PAID_IN" && type !== "PAID_OUT") || !value?.isPositive() || !reason || reason.length > 300) {
        return NextResponse.json({ error: "Choose paid in or paid out, enter a positive amount and provide a reason." }, { status: 400 });
      }
      const movement = await prisma.$transaction(async (tx) => {
        const stillOpen = await tx.cashierShift.findFirst({ where: { id: shift.id, status: "OPEN" }, select: { id: true } });
        if (!stillOpen) throw new Error("SHIFT_CLOSED");
        const created = await tx.cashMovement.create({ data: { shiftId: shift.id, actorUserId: actor.userId, type, amount: value, reason, reference: reference || null } });
        await tx.auditEvent.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "cashier_shift.movement_recorded", entityType: "CashMovement", entityId: created.id,
          metadata: { shiftId: shift.id, type, amount: value.toString(), reason },
        } });
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return NextResponse.json({ movement: { ...movement, amount: movement.amount.toString() } }, { status: 201 });
    }

    const countedCash = amount(payload.countedCash);
    const closingNote = typeof payload.note === "string" ? payload.note.trim().slice(0, 500) : "";
    if (!countedCash) return NextResponse.json({ error: "Enter a valid non-negative counted cash amount." }, { status: 400 });
    const closed = await prisma.$transaction(async (tx) => {
      const current = await tx.cashierShift.findFirst({ where: { id: shift.id, status: "OPEN" }, select: { id: true, openingFloat: true } });
      if (!current) throw new Error("SHIFT_CLOSED");
      const payments = await tx.payment.aggregate({
        where: { method: "CASH", sale: { cashierShiftId: shift.id, status: "COMPLETED" } }, _sum: { amount: true },
      });
      const movements = await tx.cashMovement.groupBy({ by: ["type"], where: { shiftId: shift.id }, _sum: { amount: true } });
      const paidIn = movements.find((m) => m.type === "PAID_IN")?._sum.amount ?? new Prisma.Decimal(0);
      const paidOut = movements.find((m) => m.type === "PAID_OUT")?._sum.amount ?? new Prisma.Decimal(0);
      const cashSales = payments._sum.amount ?? new Prisma.Decimal(0);
      const expectedCash = new Prisma.Decimal(calculateExpectedCash({
        openingFloat: current.openingFloat.toString(), cashSales: cashSales.toString(),
        paidIn: paidIn.toString(), paidOut: paidOut.toString(),
      }));
      const variance = new Prisma.Decimal(calculateCashVariance(countedCash.toString(), expectedCash.toString()));
      const result = await tx.cashierShift.updateMany({
        where: { id: shift.id, status: "OPEN" },
        data: { status: "CLOSED", closedById: actor.userId, closedAt: new Date(), countedCash, expectedCash, variance, closingNote: closingNote || null },
      });
      if (result.count !== 1) throw new Error("SHIFT_CLOSED");
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "cashier_shift.closed", entityType: "CashierShift", entityId: shift.id,
        metadata: { expectedCash: expectedCash.toString(), countedCash: countedCash.toString(), variance: variance.toString(), cashSales: cashSales.toString() },
      } });
      return { expectedCash, countedCash, variance, cashSales };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ closed: {
      expectedCash: closed.expectedCash.toString(), countedCash: closed.countedCash.toString(),
      variance: closed.variance.toString(), cashSales: closed.cashSales.toString(),
    } });
  } catch (error) {
    if (error instanceof Error && error.message === "SHIFT_CLOSED") return NextResponse.json({ error: "This cashier shift has already been closed. Refresh the page." }, { status: 409 });
    return errorResponse(error, "Cashout action could not be completed.");
  }
}
