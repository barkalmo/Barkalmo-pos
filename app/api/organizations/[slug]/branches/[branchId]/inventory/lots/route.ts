import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  const rawHorizon = request.nextUrl.searchParams.get("horizonDays");
  const horizonDays = rawHorizon === null ? 30 : Number(rawHorizon);
  if (!Number.isInteger(horizonDays) || horizonDays < 0 || horizonDays > 365) {
    return NextResponse.json({ error: "Expiry horizon must be a whole number from 0 to 365 days." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const through = new Date(today);
    through.setUTCDate(through.getUTCDate() + horizonDays);
    const lots = await prisma.inventoryLot.findMany({
      where: {
        organizationId: actor.organizationId, branchId: actor.branchId,
        remainingQuantity: { gt: 0 }, expiryDate: { not: null, lte: through },
      },
      orderBy: [{ expiryDate: "asc" }, { receivedAt: "asc" }],
      take: 500,
      select: {
        id: true, lotCode: true, manufactureDate: true, expiryDate: true,
        receivedQuantity: true, remainingQuantity: true, unitCost: true, receivedAt: true,
        product: { select: { id: true, name: true, sku: true, unitOfMeasure: true } },
        supplier: { select: { name: true } },
        purchaseOrder: { select: { orderNumber: true } },
      },
    });
    return NextResponse.json({
      horizonDays,
      lots: lots.map(lot => {
        const expiry = lot.expiryDate!;
        const daysToExpiry = Math.floor((Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth(), expiry.getUTCDate()) - today.getTime()) / 86400000);
        return {
          id: lot.id, lotCode: lot.lotCode, manufactureDate: lot.manufactureDate?.toISOString() ?? null,
          expiryDate: expiry.toISOString(), daysToExpiry,
          status: daysToExpiry < 0 ? "EXPIRED" : daysToExpiry === 0 ? "EXPIRES_TODAY" : "EXPIRING_SOON",
          receivedQuantity: lot.receivedQuantity.toString(), remainingQuantity: lot.remainingQuantity.toString(),
          unitCost: lot.unitCost?.toString() ?? null, receivedAt: lot.receivedAt.toISOString(),
          product: lot.product, supplierName: lot.supplier?.name ?? null, purchaseOrderNumber: lot.purchaseOrder?.orderNumber ?? null,
        };
      }),
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load inventory lot expiry report" }, { status: 500 });
  }
}
