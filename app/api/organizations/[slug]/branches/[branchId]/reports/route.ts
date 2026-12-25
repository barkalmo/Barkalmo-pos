import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function parseDay(value: string | null): Date | null | undefined {
  if (value === null || value === "") return null;
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? undefined : date;
}
function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "reports.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });

    const requestedFrom = parseDay(request.nextUrl.searchParams.get("from"));
    const requestedTo = parseDay(request.nextUrl.searchParams.get("to"));
    if (requestedFrom === undefined || requestedTo === undefined) return NextResponse.json({ error: "Use valid dates in YYYY-MM-DD format." }, { status: 400 });

    const today = new Date();
    const endOfToday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const to = requestedTo ?? endOfToday;
    const from = requestedFrom ?? addDays(to, -6);
    const until = addDays(to, 1);
    if (from > to) return NextResponse.json({ error: "The start date must be on or before the end date." }, { status: 400 });
    if (until.getTime() - from.getTime() > 93 * 24 * 60 * 60 * 1000) return NextResponse.json({ error: "Choose a date range of 92 days or fewer." }, { status: 400 });

    const salesWhere = { branchId: actor.branchId, status: "COMPLETED" as const, createdAt: { gte: from, lt: until } };
    const [summary, daily, paymentMix, topProducts, stock] = await Promise.all([
      prisma.sale.aggregate({ where: salesWhere, _count: { _all: true }, _sum: { grandTotal: true } }),
      prisma.$queryRaw<Array<{ day: Date; transactions: number; grossTotal: string }>>`
        SELECT DATE("createdAt") AS day, COUNT(*)::int AS transactions,
               COALESCE(SUM("grandTotal"), 0)::text AS "grossTotal"
        FROM "Sale"
        WHERE "branchId" = ${actor.branchId} AND status = 'COMPLETED'
          AND "createdAt" >= ${from} AND "createdAt" < ${until}
        GROUP BY DATE("createdAt") ORDER BY DATE("createdAt") ASC
      `,
      prisma.$queryRaw<Array<{ method: string; total: string; transactions: number }>>`
        SELECT p.method::text AS method, COALESCE(SUM(p.amount), 0)::text AS total,
               COUNT(DISTINCT s.id)::int AS transactions
        FROM "Payment" p INNER JOIN "Sale" s ON s.id = p."saleId"
        WHERE s."branchId" = ${actor.branchId} AND s.status = 'COMPLETED'
          AND s."createdAt" >= ${from} AND s."createdAt" < ${until}
        GROUP BY p.method ORDER BY SUM(p.amount) DESC
      `,
      prisma.$queryRaw<Array<{ productId: string; name: string; sku: string; quantity: string; grossTotal: string; transactions: number }>>`
        SELECT p.id AS "productId", p.name, p.sku,
               COALESCE(SUM(sl.quantity), 0)::text AS quantity,
               COALESCE(SUM(sl."lineTotal"), 0)::text AS "grossTotal",
               COUNT(DISTINCT s.id)::int AS transactions
        FROM "SaleLine" sl
        INNER JOIN "Sale" s ON s.id = sl."saleId"
        INNER JOIN "Product" p ON p.id = sl."productId"
        WHERE s."branchId" = ${actor.branchId} AND s.status = 'COMPLETED'
          AND s."createdAt" >= ${from} AND s."createdAt" < ${until}
        GROUP BY p.id, p.name, p.sku
        ORDER BY SUM(sl."lineTotal") DESC LIMIT 10
      `,
      prisma.inventoryBalance.findMany({
        where: { branchId: actor.branchId, product: { status: "ACTIVE", trackInventory: true } },
        select: { quantity: true, product: { select: { id: true, name: true, sku: true, unitOfMeasure: true } } },
        orderBy: { product: { name: "asc" } },
      }),
    ]);

    const grossSales = summary._sum.grandTotal ?? new Prisma.Decimal(0);
    const transactionCount = summary._count._all;
    return NextResponse.json({
      range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
      summary: {
        transactions: transactionCount,
        grossSales: grossSales.toString(),
        averageTransaction: transactionCount ? grossSales.div(transactionCount).toDecimalPlaces(2).toString() : "0.00",
      },
      daily: daily.map(row => ({ date: row.day.toISOString().slice(0, 10), transactions: row.transactions, grossSales: row.grossTotal })),
      paymentMix: paymentMix.map(row => ({ method: row.method, total: row.total, transactions: row.transactions })),
      topProducts: topProducts.map(row => ({ ...row })),
      stock: {
        trackedProducts: stock.length,
        totalUnits: stock.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0)).toString(),
        zeroStockProducts: stock.filter(row => row.quantity.isZero()).length,
        balances: stock.map(row => ({ ...row.product, quantity: row.quantity.toString() })),
      },
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to generate branch report" }, { status: 500 });
  }
}
