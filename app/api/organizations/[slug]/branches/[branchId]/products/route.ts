import { NextRequest, NextResponse } from "next/server";
import { Prisma, ProductCodeType, UnitOfMeasure } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const UNITS = new Set(Object.values(UnitOfMeasure));
const CODE_TYPES = new Set(Object.values(ProductCodeType));

function originIsAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; }
  catch { return false; }
}

function respondError(error: unknown, fallback: string) {
  if (error instanceof OrganizationContextError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return NextResponse.json({ error: "A product SKU or product code is already in use in this organization." }, { status: 409 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  }
  const pageSize = 50;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "products.read")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const now = new Date();
    const today = new Date(now);
    today.setUTCHours(0, 0, 0, 0);
    const where: Prisma.ProductWhereInput = {
      organizationId: actor.organizationId,
      status: { not: "ARCHIVED" },
      ...(search ? { OR: [
        { name: { contains: search, mode: "insensitive" } },
        { sku: { contains: search, mode: "insensitive" } },
        { codes: { some: { value: { contains: search, mode: "insensitive" } } } },
      ] } : {}),
    };
    const [products, total] = await Promise.all([
      prisma.product.findMany({
      where,
      orderBy: [{ name: "asc" }, { sku: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, name: true, sku: true, description: true, unitPrice: true,
        unitOfMeasure: true, quantityScale: true, trackInventory: true, status: true,
        codes: { select: { id: true, value: true, type: true }, orderBy: { value: "asc" } },
        inventory: { where: { branchId: actor.branchId }, select: { quantity: true } },
        inventoryLots: {
          where: { branchId: actor.branchId, remainingQuantity: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gte: today } }] },
          select: { remainingQuantity: true },
        },
        onlineStockReservations: {
          where: { organizationId: actor.organizationId, branchId: actor.branchId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          select: { quantity: true },
        },
      },
      }),
      prisma.product.count({ where }),
    ]);
    return NextResponse.json({
      branchId: actor.branchId,
      page, pageSize, total, hasMore: page * pageSize < total,
      products: products.map((product) => ({
        ...product,
        unitPrice: product.unitPrice.toString(),
        branchStock: product.trackInventory
          ? Prisma.Decimal.max(new Prisma.Decimal(0),
              product.inventoryLots.reduce((sum, lot) => sum.plus(lot.remainingQuantity), new Prisma.Decimal(0))
                .minus(product.onlineStockReservations.reduce((sum, reservation) => sum.plus(reservation.quantity), new Prisma.Decimal(0)))
            ).toString()
          : "0",
        inventory: undefined,
        inventoryLots: undefined,
        onlineStockReservations: undefined,
      })),
    });
  } catch (error) {
    return respondError(error, "Unable to load the product catalogue");
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "A product object is required" }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const sku = typeof payload.sku === "string" ? payload.sku.trim().toUpperCase() : "";
  const unitPrice = typeof payload.unitPrice === "string" ? payload.unitPrice.trim() : "";
  const description = typeof payload.description === "string" ? payload.description.trim() : null;
  const unitOfMeasure = payload.unitOfMeasure;
  const quantityScale = payload.quantityScale;
  const trackInventory = payload.trackInventory;
  const codes = payload.codes === undefined ? [] : payload.codes;

  if (
    !name || name.length > 160 ||
    !/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(sku) ||
    !/^\d{1,16}(?:\.\d{1,2})?$/.test(unitPrice) ||
    !UNITS.has(unitOfMeasure as UnitOfMeasure) ||
    !Number.isInteger(quantityScale) || (quantityScale as number) < 0 || (quantityScale as number) > 3 ||
    typeof trackInventory !== "boolean" ||
    (description !== null && description.length > 2000) ||
    !Array.isArray(codes) || codes.length > 20
  ) {
    return NextResponse.json({ error: "Check the product name, SKU, price, unit, quantity precision and product codes." }, { status: 400 });
  }

  const parsedCodes: { value: string; type: ProductCodeType }[] = [];
  for (const item of codes) {
    if (!item || typeof item !== "object") {
      return NextResponse.json({ error: "Each product code must include a value and type." }, { status: 400 });
    }
    const code = item as Record<string, unknown>;
    const value = typeof code.value === "string" ? code.value.trim() : "";
    if (!value || value.length > 128 || !CODE_TYPES.has(code.type as ProductCodeType)) {
      return NextResponse.json({ error: "Each product code must include a valid value and code type." }, { status: 400 });
    }
    parsedCodes.push({ value, type: code.type as ProductCodeType });
  }
  if (new Set(parsedCodes.map((code) => code.value)).size !== parsedCodes.length) {
    return NextResponse.json({ error: "Product codes must be unique." }, { status: 400 });
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "products.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const result = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          organizationId: actor.organizationId,
          name,
          sku,
          description: description || null,
          unitPrice: new Prisma.Decimal(unitPrice),
          unitOfMeasure: unitOfMeasure as UnitOfMeasure,
          quantityScale: quantityScale as number,
          trackInventory,
          codes: { create: parsedCodes.map((code) => ({ organizationId: actor.organizationId, ...code })) },
        },
        select: {
          id: true, name: true, sku: true, description: true, unitPrice: true,
          unitOfMeasure: true, quantityScale: true, trackInventory: true,
          codes: { select: { value: true, type: true } },
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "product.created",
          entityType: "Product",
          entityId: product.id,
          metadata: { sku: product.sku, codeCount: product.codes.length },
        },
      });
      return product;
    });
    return NextResponse.json({
      product: { ...result, unitPrice: result.unitPrice.toString() },
    }, { status: 201 });
  } catch (error) {
    return respondError(error, "Unable to create the product");
  }
}
