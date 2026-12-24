import { NextRequest, NextResponse } from "next/server";
import { Prisma, OnlineFulfillmentType } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid order request is required." }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "A valid order request is required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const branchId = typeof input.branchId === "string" ? input.branchId : "";
  const customerName = typeof input.customerName === "string" ? input.customerName.trim() : "";
  const customerPhone = typeof input.customerPhone === "string" ? input.customerPhone.trim() : "";
  const customerEmail = typeof input.customerEmail === "string" ? input.customerEmail.trim().toLowerCase() : "";
  const fulfillmentType = input.fulfillmentType;
  const deliveryAddress = typeof input.deliveryAddress === "string" ? input.deliveryAddress.trim() : "";
  const customerNote = typeof input.customerNote === "string" ? input.customerNote.trim() : "";
  const rawLines = input.items;
  if (!branchId || customerName.length < 2 || customerName.length > 120 ||
      customerPhone.length < 7 || customerPhone.length > 30 ||
      (customerEmail && (customerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail))) ||
      !Object.values(OnlineFulfillmentType).includes(fulfillmentType as OnlineFulfillmentType) ||
      (fulfillmentType === "DELIVERY" && (!deliveryAddress || deliveryAddress.length > 500)) ||
      customerNote.length > 1000 || !Array.isArray(rawLines) || rawLines.length < 1 || rawLines.length > 40) {
    return NextResponse.json({ error: "Check your contact details, fulfilment choice and order items." }, { status: 400 });
  }
  const quantities = new Map<string, Prisma.Decimal>();
  for (const raw of rawLines) {
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "An order item is invalid." }, { status: 400 });
    const line = raw as Record<string, unknown>;
    const productId = typeof line.productId === "string" ? line.productId : "";
    const quantityText = typeof line.quantity === "string" ? line.quantity : "";
    if (!productId || !/^\d{1,9}(?:\.\d{1,3})?$/.test(quantityText)) return NextResponse.json({ error: "An order item has an invalid product or quantity." }, { status: 400 });
    const quantity = new Prisma.Decimal(quantityText);
    if (quantity.lte(0) || quantity.gt(999999)) return NextResponse.json({ error: "Order quantities must be greater than zero." }, { status: 400 });
    quantities.set(productId, (quantities.get(productId) ?? new Prisma.Decimal(0)).add(quantity));
  }
  if (quantities.size !== rawLines.length) return NextResponse.json({ error: "Each product may appear only once in the order." }, { status: 400 });

  const { slug } = await params;
  const organization = await prisma.organization.findFirst({ where: { slug, status: "ACTIVE" }, select: { id: true, name: true } });
  if (!organization) return NextResponse.json({ error: "Store not found." }, { status: 404 });

  try {
    const order = await prisma.$transaction(async tx => {
      const branch = await tx.branch.findFirst({ where: { id: branchId, organizationId: organization.id, status: "ACTIVE" }, select: { id: true } });
      if (!branch) throw new Error("STORE_BRANCH_NOT_FOUND");
      const products = await tx.product.findMany({
        where: { organizationId: organization.id, status: "ACTIVE", id: { in: [...quantities.keys()] } },
        select: { id: true, name: true, sku: true, unitPrice: true, quantityScale: true },
      });
      if (products.length !== quantities.size) throw new Error("STORE_PRODUCT_UNAVAILABLE");
      const lines = products.map(product => {
        const quantity = quantities.get(product.id)!;
        if (quantity.decimalPlaces() > product.quantityScale) throw new Error("STORE_INVALID_QUANTITY_PRECISION");
        const lineTotal = product.unitPrice.mul(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        return { organizationId: organization.id, productId: product.id, productName: product.name, sku: product.sku, quantity, unitPrice: product.unitPrice, lineTotal };
      });
      const subtotal = lines.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      return tx.onlineOrder.create({
        data: {
          organizationId: organization.id, branchId: branch.id, customerName, customerPhone,
          customerEmail: customerEmail || null, fulfillmentType: fulfillmentType as OnlineFulfillmentType,
          deliveryAddress: fulfillmentType === "DELIVERY" ? deliveryAddress : null,
          customerNote: customerNote || null, subtotal, total: subtotal, lines: { create: lines },
        },
        select: { id: true, status: true, total: true, createdAt: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({
      order: { reference: order.id.slice(-8).toUpperCase(), status: order.status, total: order.total.toString(), createdAt: order.createdAt.toISOString() },
      message: "Your order has been received. The store will contact you to confirm availability and fulfilment.",
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "STORE_BRANCH_NOT_FOUND") return NextResponse.json({ error: "Please choose an available store branch." }, { status: 400 });
    if (error instanceof Error && error.message === "STORE_PRODUCT_UNAVAILABLE") return NextResponse.json({ error: "One or more products are no longer available. Refresh the catalogue and try again." }, { status: 409 });
    if (error instanceof Error && error.message === "STORE_INVALID_QUANTITY_PRECISION") return NextResponse.json({ error: "A quantity uses more decimal places than the product supports." }, { status: 400 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "The order could not be confirmed due to a concurrent update. Please try again." }, { status: 409 });
    return NextResponse.json({ error: "Unable to submit your order right now." }, { status: 500 });
  }
}
