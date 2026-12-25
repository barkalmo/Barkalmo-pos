import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  const pageSize = 50;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "purchasing.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const orderWhere: Prisma.PurchaseOrderWhereInput = {
      organizationId: actor.organizationId, branchId: actor.branchId,
      ...(search ? { OR: [
        { orderNumber: { contains: search, mode: "insensitive" } },
        { supplier: { name: { contains: search, mode: "insensitive" } } },
      ] } : {}),
    };
    const [orders, total, products, statusGroups, overdueOrders] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where: orderWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize, take: pageSize,
        select: { id: true, orderNumber: true, status: true, notes: true, orderedAt: true, expectedAt: true, receivedAt: true, supplier: { select: { id: true, name: true } }, lines: { select: { id: true, orderedQuantity: true, receivedQuantity: true, unitCost: true, product: { select: { id: true, name: true, sku: true, unitOfMeasure: true } } } } },
      }),
      prisma.purchaseOrder.count({ where: orderWhere }),
      prisma.product.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, sku: true, unitOfMeasure: true, quantityScale: true, trackInventory: true } }),
      prisma.purchaseOrder.groupBy({
        by: ["status"],
        where: { organizationId: actor.organizationId, branchId: actor.branchId },
        _count: { _all: true },
      }),
      prisma.purchaseOrder.count({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] }, expectedAt: { lt: new Date() } },
      }),
    ]);
    const statusCounts = Object.fromEntries(statusGroups.map(group => [group.status, group._count._all]));
    return NextResponse.json({
      page, pageSize, total, hasMore: page * pageSize < total,
      summary: {
        total: Object.values(statusCounts).reduce((sum, count) => sum + count, 0),
        open: (statusCounts.ORDERED || 0) + (statusCounts.PARTIALLY_RECEIVED || 0),
        overdue: overdueOrders,
        byStatus: statusCounts,
      },
      orders: orders.map(o => ({ ...o, orderedAt: o.orderedAt?.toISOString() ?? null, expectedAt: o.expectedAt?.toISOString() ?? null, receivedAt: o.receivedAt?.toISOString() ?? null, lines: o.lines.map(l => ({ ...l, orderedQuantity: l.orderedQuantity.toString(), receivedQuantity: l.receivedQuantity.toString(), unitCost: l.unitCost.toString() })) })),
      products,
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load purchase orders" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Purchase order details are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  const supplierId = typeof p.supplierId === "string" ? p.supplierId : "";
  const orderNumber = typeof p.orderNumber === "string" ? p.orderNumber.trim().toUpperCase() : "";
  const notes = typeof p.notes === "string" ? p.notes.trim() : "";
  const expectedAt = typeof p.expectedAt === "string" && p.expectedAt ? new Date(p.expectedAt) : null;
  if (!supplierId || !/^[A-Z0-9][A-Z0-9._/-]{1,39}$/.test(orderNumber) || notes.length > 1000 || (expectedAt && Number.isNaN(expectedAt.getTime())) || !Array.isArray(p.lines) || p.lines.length < 1 || p.lines.length > 100) {
    return NextResponse.json({ error: "Check order number, supplier, expected date and order lines." }, { status: 400 });
  }
  const lineMap = new Map<string, { quantity: Prisma.Decimal; unitCost: Prisma.Decimal }>();
  for (const raw of p.lines) {
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid order line" }, { status: 400 });
    const line = raw as Record<string, unknown>;
    if (typeof line.productId !== "string" || typeof line.quantity !== "string" || !/^\d{1,12}(?:\.\d{1,3})?$/.test(line.quantity) || typeof line.unitCost !== "string" || !/^\d{1,14}(?:\.\d{1,2})?$/.test(line.unitCost)) return NextResponse.json({ error: "Order quantities and unit costs must be valid positive decimals." }, { status: 400 });
    const quantity = new Prisma.Decimal(line.quantity), unitCost = new Prisma.Decimal(line.unitCost);
    if (!quantity.isPositive() || !unitCost.isPositive() || lineMap.has(line.productId)) return NextResponse.json({ error: "Order lines must be unique with positive quantities and unit costs." }, { status: 400 });
    lineMap.set(line.productId, { quantity, unitCost });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "purchasing.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const order = await prisma.$transaction(async tx => {
      const supplier = await tx.supplier.findFirst({ where: { id: supplierId, organizationId: actor.organizationId, status: "ACTIVE" }, select: { id: true } });
      if (!supplier) throw new Error("Supplier not found");
      const products = await tx.product.findMany({ where: { organizationId: actor.organizationId, id: { in: [...lineMap.keys()] }, status: "ACTIVE" }, select: { id: true, quantityScale: true } });
      if (products.length !== lineMap.size) throw new Error("One or more products are unavailable");
      for (const product of products) if (lineMap.get(product.id)!.quantity.decimalPlaces() > product.quantityScale) throw new Error("An order quantity exceeds product precision");
      const created = await tx.purchaseOrder.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, supplierId, orderNumber,
          status: "ORDERED", orderedAt: new Date(), expectedAt, notes: notes || null,
          lines: { create: [...lineMap.entries()].map(([productId, value]) => ({ productId, orderedQuantity: value.quantity, unitCost: value.unitCost })) },
        },
        select: { id: true, orderNumber: true, status: true, orderedAt: true },
      });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "purchase_order.created", entityType: "PurchaseOrder", entityId: created.id, metadata: { orderNumber, supplierId, lineCount: lineMap.size } } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ order: { ...order, orderedAt: order.orderedAt?.toISOString() ?? null } }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That purchase order number is already used for this branch." }, { status: 409 });
    if (error instanceof Error && /not found|unavailable|precision/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "Unable to create purchase order" }, { status: 500 });
  }
}
