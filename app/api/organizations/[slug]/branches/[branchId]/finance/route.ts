import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const methods = ["CASH", "CARD", "MOBILE_MONEY", "BANK_TRANSFER", "CREDIT"] as const;
function originIsAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}
function amount(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
  const parsed = new Prisma.Decimal(value);
  return parsed.isFinite() && parsed.isPositive() ? parsed : null;
}
function errorResponse(error: unknown, fallback: string) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "finance.read") && !hasPermission(actor.permissions, "finance.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const organization = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { currencyCode: true, timeZone: true } });
    if (!organization) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const where = { organizationId: actor.organizationId, branchId: actor.branchId, voidedAt: null };
    const [entries, income, expenses] = await Promise.all([
      prisma.financeEntry.findMany({
        where, orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }], take: 250,
        include: { createdBy: { select: { displayName: true } } },
      }),
      prisma.financeEntry.aggregate({ where: { ...where, type: "INCOME", entryDate: { gte: monthStart, lt: nextMonth } }, _sum: { amount: true }, _count: true }),
      prisma.financeEntry.aggregate({ where: { ...where, type: "EXPENSE", entryDate: { gte: monthStart, lt: nextMonth } }, _sum: { amount: true }, _count: true }),
    ]);
    return NextResponse.json({
      currencyCode: organization.currencyCode,
      timeZone: organization.timeZone,
      entries: entries.map(entry => ({ ...entry, amount: entry.amount.toString(), entryDate: entry.entryDate.toISOString().slice(0, 10), createdAt: entry.createdAt.toISOString(), voidedAt: entry.voidedAt?.toISOString() ?? null })),
      month: {
        income: (income._sum.amount ?? new Prisma.Decimal(0)).toString(),
        expenses: (expenses._sum.amount ?? new Prisma.Decimal(0)).toString(),
        incomeCount: income._count,
        expenseCount: expenses._count,
      },
      canManage: hasPermission(actor.permissions, "finance.manage"),
    });
  } catch (error) { return errorResponse(error, "Unable to load branch finance ledger"); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originIsAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "finance.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const type = payload.type;
    const value = amount(payload.amount);
    const category = typeof payload.category === "string" ? payload.category.trim() : "";
    const description = typeof payload.description === "string" ? payload.description.trim() : "";
    const reference = typeof payload.reference === "string" ? payload.reference.trim() : "";
    const paymentMethod = payload.paymentMethod;
    const dateText = typeof payload.entryDate === "string" ? payload.entryDate : "";
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText);
    const entryDate = dateMatch ? new Date(Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]))) : null;
    if ((type !== "EXPENSE" && type !== "INCOME") || !value || !category || category.length > 80 || !description || description.length > 500 || !methods.includes(paymentMethod as typeof methods[number]) || reference.length > 120 || !entryDate || entryDate.toISOString().slice(0, 10) !== dateText) {
      return NextResponse.json({ error: "Check the type, category, description, positive amount, payment method and date." }, { status: 400 });
    }
    const created = await prisma.$transaction(async tx => {
      const entry = await tx.financeEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, type, category, description,
        amount: value, paymentMethod: paymentMethod as typeof methods[number], reference: reference || null,
        entryDate, createdById: actor.userId,
      }, include: { createdBy: { select: { displayName: true } } } });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "finance.entry.created", entityType: "FinanceEntry", entityId: entry.id,
        metadata: { type, category, amount: value.toString(), paymentMethod: paymentMethod as string, entryDate: dateText },
      } });
      return entry;
    });
    return NextResponse.json({ entry: { ...created, amount: created.amount.toString(), entryDate: created.entryDate.toISOString().slice(0, 10), createdAt: created.createdAt.toISOString() } }, { status: 201 });
  } catch (error) { return errorResponse(error, "Finance entry could not be recorded"); }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originIsAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const id = typeof payload.id === "string" ? payload.id : "";
  const reason = typeof payload.reason === "string" ? payload.reason.trim() : "";
  if (!id || reason.length < 3 || reason.length > 300) return NextResponse.json({ error: "Select an entry and provide a void reason (3–300 characters)." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "finance.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const entry = await tx.financeEntry.findFirst({ where: { id, organizationId: actor.organizationId, branchId: actor.branchId, voidedAt: null }, select: { id: true, type: true, amount: true } });
      if (!entry) return null;
      const changed = await tx.financeEntry.updateMany({ where: { id: entry.id, organizationId: actor.organizationId, branchId: actor.branchId, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actor.userId, voidReason: reason } });
      if (changed.count !== 1) return null;
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "finance.entry.voided", entityType: "FinanceEntry", entityId: entry.id,
        metadata: { type: entry.type, amount: entry.amount.toString(), reason },
      } });
      return entry;
    });
    if (!result) return NextResponse.json({ error: "Entry was not found or has already been voided. Refresh and retry." }, { status: 409 });
    return NextResponse.json({ voided: true });
  } catch (error) { return errorResponse(error, "Finance entry could not be voided"); }
}
