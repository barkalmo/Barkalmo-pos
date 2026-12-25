import { NextRequest, NextResponse } from "next/server";
import { FinanceEntryType, PaymentMethod, Prisma, SaleStatus } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function dateValue(value: string | null) {
  if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function errorResponse(error: unknown) {
  if (error instanceof OrganizationContextError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unable to load branch reports." }, { status: 500 });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  const today = new Date();
  const defaultFrom = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const fromParam = request.nextUrl.searchParams.get("from");
  const toParam = request.nextUrl.searchParams.get("to");
  const from = fromParam ? dateValue(fromParam) : defaultFrom;
  const to = toParam ? dateValue(toParam) : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  if (!from || !to || from > to) {
    return NextResponse.json({ error: "Choose a valid date range with the start date on or before the end date." }, { status: 400 });
  }
  const dayCount = Math.floor((to.getTime() - from.getTime()) / 86400000) + 1;
  if (dayCount > 366) {
    return NextResponse.json({ error: "Report date ranges cannot exceed 366 days." }, { status: 400 });
  }
  const until = new Date(to.getTime() + 86400000);

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "reports.read")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const organization = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { currencyCode: true, timeZone: true } });
    if (!organization) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });

    const saleWhere: Prisma.SaleWhereInput = {
      branchId: actor.branchId,
      status: SaleStatus.COMPLETED,
      createdAt: { gte: from, lt: until },
    };
    const financeWhere = {
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      voidedAt: null,
      entryDate: { gte: from, lte: to },
    };

    const [salesSummary, dailySales, paymentMix, topProducts, financeGroups] = await Promise.all([
      prisma.sale.aggregate({
        where: saleWhere,
        _count: { _all: true },
        _sum: { subtotal: true, taxTotal: true, grandTotal: true },
      }),
      prisma.$queryRaw<Array<{ day: Date; transactions: number; gross: string }>>(Prisma.sql`
        SELECT DATE_TRUNC('day', "createdAt") AS day,
               COUNT(*)::int AS transactions,
               COALESCE(SUM("grandTotal"), 0)::text AS gross
        FROM "Sale"
        WHERE "branchId" = ${actor.branchId}
          AND "status" = 'COMPLETED'
          AND "createdAt" >= ${from}
          AND "createdAt" < ${until}
        GROUP BY DATE_TRUNC('day', "createdAt")
        ORDER BY day ASC
      `),
      prisma.$queryRaw<Array<{ method: PaymentMethod; amount: string; transactions: number }>>(Prisma.sql`
        SELECT p."method", COALESCE(SUM(p."amount"), 0)::text AS amount,
               COUNT(DISTINCT s."id")::int AS transactions
        FROM "Payment" p
        INNER JOIN "Sale" s ON s."id" = p."saleId"
        WHERE s."branchId" = ${actor.branchId}
          AND s."status" = 'COMPLETED'
          AND s."createdAt" >= ${from}
          AND s."createdAt" < ${until}
        GROUP BY p."method"
        ORDER BY SUM(p."amount") DESC
      `),
      prisma.$queryRaw<Array<{ productId: string; name: string; sku: string; quantity: string; revenue: string }>>(Prisma.sql`
        SELECT p."id" AS "productId", p."name", p."sku",
               COALESCE(SUM(sl."quantity"), 0)::text AS quantity,
               COALESCE(SUM(sl."lineTotal"), 0)::text AS revenue
        FROM "SaleLine" sl
        INNER JOIN "Sale" s ON s."id" = sl."saleId"
        INNER JOIN "Product" p ON p."id" = sl."productId"
        WHERE s."branchId" = ${actor.branchId}
          AND s."status" = 'COMPLETED'
          AND s."createdAt" >= ${from}
          AND s."createdAt" < ${until}
        GROUP BY p."id", p."name", p."sku"
        ORDER BY SUM(sl."lineTotal") DESC
        LIMIT 10
      `),
      prisma.financeEntry.groupBy({
        by: ["type"],
        where: financeWhere,
        _sum: { amount: true },
      }),
    ]);

    const finance = {
      income: financeGroups.find((item) => item.type === FinanceEntryType.INCOME)?._sum.amount?.toString() ?? "0",
      expenses: financeGroups.find((item) => item.type === FinanceEntryType.EXPENSE)?._sum.amount?.toString() ?? "0",
    };

    return NextResponse.json({
      organization: { currencyCode: organization.currencyCode, timeZone: organization.timeZone },
      branch: { id: actor.branchId, name: actor.branchName },
      range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
      sales: {
        transactions: salesSummary._count._all,
        subtotal: (salesSummary._sum.subtotal ?? new Prisma.Decimal(0)).toString(),
        tax: (salesSummary._sum.taxTotal ?? new Prisma.Decimal(0)).toString(),
        gross: (salesSummary._sum.grandTotal ?? new Prisma.Decimal(0)).toString(),
      },
      dailySales: dailySales.map((item) => ({
        day: item.day.toISOString().slice(0, 10),
        transactions: item.transactions,
        gross: item.gross,
      })),
      paymentMix: paymentMix.map((item) => ({
        method: item.method,
        amount: item.amount,
        transactions: item.transactions,
      })),
      topProducts,
      finance,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
