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
function decimal(value: unknown, fallback?: string) {
  const input = value === undefined && fallback !== undefined ? fallback : value;
  if (typeof input !== "string" || !/^\d{1,12}(?:\.\d{1,4})?$/.test(input)) return null;
  try { return new Prisma.Decimal(input); } catch { return null; }
}
function failure(error: unknown, fallback: string) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "A promotion with this code already exists in the organization." }, { status: 409 });
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  }
  const pageSize = 50;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "promotions.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const where: Prisma.PromotionWhereInput = {
      organizationId: actor.organizationId,
      ...(search ? { OR: [
        { name: { contains: search, mode: "insensitive" } },
        { code: { contains: search, mode: "insensitive" } },
      ] } : {}),
    };
    const includeProducts = request.nextUrl.searchParams.get("includeProducts") === "1";
    const [promotions, total, availableProducts] = await Promise.all([
      prisma.promotion.findMany({
        where,
        orderBy: [{ active: "desc" }, { startsAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { redemptions: true } }, products: { select: { id: true, name: true, sku: true } } },
      }),
      prisma.promotion.count({ where }),
      includeProducts ? prisma.product.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE" }, orderBy: [{ name: "asc" }, { sku: "asc" }], take: 500, select: { id: true, name: true, sku: true } }) : Promise.resolve([]),
    ]);
    return NextResponse.json({ page, pageSize, total, hasMore: page * pageSize < total, ...(includeProducts ? { availableProducts } : {}), promotions: promotions.map(p => ({
      id: p.id, name: p.name, code: p.code, discountType: p.discountType,
      discountValue: p.discountValue.toString(), minimumSubtotal: p.minimumSubtotal.toString(),
      maximumDiscount: p.maximumDiscount?.toString() ?? null, startsAt: p.startsAt.toISOString(),
      endsAt: p.endsAt?.toISOString() ?? null, usageLimit: p.usageLimit, active: p.active,
      redeemedCount: p._count.redemptions, products: p.products, createdAt: p.createdAt.toISOString(),
    })) });
  } catch (error) { return failure(error, "Unable to load promotions"); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Promotion details are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  const name = typeof p.name === "string" ? p.name.trim() : "";
  const code = typeof p.code === "string" ? p.code.trim().toUpperCase() : "";
  const discountValue = decimal(p.discountValue);
  const minimumSubtotal = decimal(p.minimumSubtotal, "0");
  const hasMaximumDiscount = p.maximumDiscount !== undefined && p.maximumDiscount !== null && p.maximumDiscount !== "";
  const maximumDiscount = hasMaximumDiscount ? decimal(p.maximumDiscount) : null;
  const startsAt = typeof p.startsAt === "string" ? new Date(p.startsAt) : new Date(NaN);
  const endsAt = p.endsAt === undefined || p.endsAt === null || p.endsAt === "" ? null : typeof p.endsAt === "string" ? new Date(p.endsAt) : new Date(NaN);
  const usageLimit = p.usageLimit === undefined || p.usageLimit === null || p.usageLimit === "" ? null : p.usageLimit;
  const productIds = p.productIds === undefined ? [] : p.productIds;
  if (name.length < 2 || name.length > 100 || !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(code) ||
      (p.discountType !== "PERCENTAGE" && p.discountType !== "FIXED_AMOUNT") ||
      !discountValue?.isPositive() || !minimumSubtotal || minimumSubtotal.isNegative() ||
      (hasMaximumDiscount && (!maximumDiscount || !maximumDiscount.isPositive())) ||
      (p.discountType === "PERCENTAGE" && discountValue.greaterThan(100)) ||
      !Number.isFinite(startsAt.getTime()) || (endsAt && (!Number.isFinite(endsAt.getTime()) || endsAt <= startsAt)) ||
      (usageLimit !== null && (!Number.isInteger(usageLimit) || Number(usageLimit) < 1 || Number(usageLimit) > 10000000)) ||
      !Array.isArray(productIds) || productIds.length > 500 || productIds.some(id => typeof id !== "string" || !id || id.length > 128) || new Set(productIds).size !== productIds.length) {
    return NextResponse.json({ error: "Enter a valid name, unique code, discount, date range and optional usage limit." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "promotions.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const promotion = await prisma.$transaction(async tx => {
      const created = await tx.promotion.create({ data: {
        organizationId: actor.organizationId, name, code,
        discountType: p.discountType as "PERCENTAGE" | "FIXED_AMOUNT",
        discountValue, minimumSubtotal, maximumDiscount, startsAt, endsAt,
        usageLimit: usageLimit === null ? null : Number(usageLimit), active: true,
        products: productIds.length ? { connect: (productIds as string[]).map(id => ({ id })) } : undefined,
      } });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "promotion.created", entityType: "Promotion", entityId: created.id,
        metadata: { name, code, discountType: created.discountType, discountValue: created.discountValue.toString() },
      } });
      return created;
    });
    return NextResponse.json({ promotion: {
      id: promotion.id, name: promotion.name, code: promotion.code, discountType: promotion.discountType,
      discountValue: promotion.discountValue.toString(), minimumSubtotal: promotion.minimumSubtotal.toString(),
      maximumDiscount: promotion.maximumDiscount?.toString() ?? null, startsAt: promotion.startsAt.toISOString(),
      endsAt: promotion.endsAt?.toISOString() ?? null, usageLimit: promotion.usageLimit, active: promotion.active, redeemedCount: 0,
    } }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "PROMOTION_PRODUCTS_INVALID") return NextResponse.json({ error: "Select active products from this organization only." }, { status: 400 });
    return failure(error, "Unable to create promotion");
  }
}
