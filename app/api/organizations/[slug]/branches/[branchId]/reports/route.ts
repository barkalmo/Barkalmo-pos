import { NextRequest, NextResponse } from "next/server";
import { FinanceEntryType, PaymentMethod, Prisma, SaleStatus } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { dateAtStartOfDayUtc, dateInTimeZone, isCalendarDate, nextCalendarDate } from "@/lib/domain/time-zone";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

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
  const fromParam = request.nextUrl.searchParams.get("from");
  const toParam = request.nextUrl.searchParams.get("to");
  if ((fromParam && !isCalendarDate(fromParam)) || (toParam && !isCalendarDate(toParam))) {
    return NextResponse.json({ error: "Choose valid calendar dates for the report range." }, { status: 400 });
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "reports.read")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const organization = await prisma.organization.findUnique({
      where: { id: actor.organizationId },
      select: { currencyCode: true, timeZone: true },
    });
    if (!organization) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });

    const today = dateInTimeZone(new Date(), organization.timeZone);
    const from = fromParam ?? today.slice(0, 8) + "01";
    const to = toParam ?? today;
    if (from > to) {
      return NextResponse.json({ error: "Choose a valid date range with the start date on or before the end date." }, { status: 400 });
    }
    const dayCount = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86400000 + 1;
    if (dayCount > 366) {
      return NextResponse.json({ error: "Report date ranges cannot exceed 366 days." }, { status: 400 });
    }

    const salesFrom = dateAtStartOfDayUtc(from, organization.timeZone);
    const salesUntil = dateAtStartOfDayUtc(nextCalendarDate(to), organization.timeZone);
    // FinanceEntry.entryDate is a PostgreSQL DATE, so its filters use the selected
    // calendar dates directly rather than converting them to timestamp instants.
    const financeFrom = new Date(`${from}T00:00:00.000Z`);
    const financeTo = new Date(`${to}T00:00:00.000Z`);

    const saleWhere: Prisma.SaleWhereInput = {
      branchId: actor.branchId,
      status: { in: [SaleStatus.COMPLETED, SaleStatus.PARTIALLY_REFUNDED, SaleStatus.REFUNDED] },
      createdAt: { gte: salesFrom, lt: salesUntil },
    };
    const financeWhere = {
      organizationId: actor.organizationId,
      branchId: actor.branchId,
      voidedAt: null,
      entryDate: { gte: financeFrom, lte: financeTo },
    };

    const [salesSummary, returnSummary, dailySales, paymentMix, topProducts, financeGroups] = await Promise.all([
      prisma.sale.aggregate({
        where: saleWhere,
        _count: { _all: true },
        _sum: { subtotal: true, taxTotal: true, grandTotal: true },
      }),
      prisma.saleReturn.aggregate({
        where: { sale: { is: saleWhere } },
        _sum: { total: true },
      }),
      prisma.$queryRaw<Array<{ day: string; transactions: number; net: string }>>(Prisma.sql`
        SELECT TO_CHAR(
                 DATE_TRUNC('day', "createdAt" AT TIME ZONE ${organization.timeZone}),
                 'YYYY-MM-DD'
               ) AS day,
               COUNT(*)::int AS transactions,
               COALESCE(SUM(s."grandTotal" - COALESCE(r."refundTotal", 0)), 0)::text AS net
        FROM "Sale" s
        LEFT JOIN (
          SELECT "saleId", SUM("total") AS "refundTotal"
          FROM "SaleReturn"
          GROUP BY "saleId"
        ) r ON r."saleId" = s."id"
        WHERE s."branchId" = ${actor.branchId}
          AND s."status" IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
          AND s."createdAt" >= ${salesFrom}
          AND s."createdAt" < ${salesUntil}
        GROUP BY 1
        ORDER BY 1 ASC
      `),
      prisma.$queryRaw<Array<{ method: PaymentMethod; amount: string; transactions: number }>>(Prisma.sql`
        SELECT tender."method", COALESCE(SUM(tender."amount"), 0)::text AS amount,
               COUNT(DISTINCT tender."saleId")::int AS transactions
        FROM (
          SELECT p."method", p."amount", s."id" AS "saleId"
          FROM "Payment" p
          INNER JOIN "Sale" s ON s."id" = p."saleId"
          WHERE s."branchId" = ${actor.branchId}
            AND s."status" IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
            AND s."createdAt" >= ${salesFrom}
            AND s."createdAt" < ${salesUntil}
          UNION ALL
          SELECT sr."refundMethod" AS "method", -sr."total" AS "amount", s."id" AS "saleId"
          FROM "SaleReturn" sr
          INNER JOIN "Sale" s ON s."id" = sr."saleId"
          WHERE s."branchId" = ${actor.branchId}
            AND s."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED')
            AND s."createdAt" >= ${salesFrom}
            AND s."createdAt" < ${salesUntil}
        ) tender
        GROUP BY tender."method"
        ORDER BY SUM(tender."amount") DESC
      `),
      prisma.$queryRaw<Array<{ productId: string; name: string; sku: string; quantity: string; revenue: string }>>(Prisma.sql`
        SELECT p."id" AS "productId", p."name", p."sku",
               COALESCE(SUM(sl."quantity" - COALESCE(r."returnedQuantity", 0)), 0)::text AS quantity,
               COALESCE(SUM(sl."lineTotal" - COALESCE(r."refundAmount", 0)), 0)::text AS revenue
        FROM "SaleLine" sl
        INNER JOIN "Sale" s ON s."id" = sl."saleId"
        INNER JOIN "Product" p ON p."id" = sl."productId"
        LEFT JOIN (
          SELECT "saleLineId", SUM("quantity") AS "returnedQuantity", SUM("refundAmount") AS "refundAmount"
          FROM "SaleReturnLine"
          GROUP BY "saleLineId"
        ) r ON r."saleLineId" = sl."id"
        WHERE s."branchId" = ${actor.branchId}
          AND s."status" IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
          AND s."createdAt" >= ${salesFrom}
          AND s."createdAt" < ${salesUntil}
        GROUP BY p."id", p."name", p."sku"
        HAVING SUM(sl."lineTotal" - COALESCE(r."refundAmount", 0)) > 0
        ORDER BY SUM(sl."lineTotal" - COALESCE(r."refundAmount", 0)) DESC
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
      range: { from, to },
      sales: {
        transactions: salesSummary._count._all,
        subtotal: (salesSummary._sum.subtotal ?? new Prisma.Decimal(0)).toString(),
        tax: (salesSummary._sum.taxTotal ?? new Prisma.Decimal(0)).toString(),
        gross: (salesSummary._sum.grandTotal ?? new Prisma.Decimal(0)).toString(),
        returns: (returnSummary._sum.total ?? new Prisma.Decimal(0)).toString(),
        net: (salesSummary._sum.grandTotal ?? new Prisma.Decimal(0)).minus(returnSummary._sum.total ?? new Prisma.Decimal(0)).toString(),
      },
      dailySales,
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
