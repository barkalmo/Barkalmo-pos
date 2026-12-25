import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function originIsAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; }
  catch { return false; }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const rules = await prisma.inventoryReorderRule.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, active: true },
      include: { product: { select: { id: true, name: true, sku: true, unitOfMeasure: true } } },
      orderBy: [{ product: { name: "asc" } }],
    });
    const balances = await prisma.inventoryBalance.findMany({
      where: { branchId: actor.branchId, productId: { in: rules.map(rule => rule.productId) } },
      select: { productId: true, quantity: true },
    });
    const quantities = new Map(balances.map(balance => [balance.productId, balance.quantity]));
    return NextResponse.json({ rules: rules.map(rule => ({
      id: rule.id, productId: rule.productId, product: rule.product,
      minimumQuantity: rule.minimumQuantity.toString(), targetQuantity: rule.targetQuantity.toString(),
      currentQuantity: quantities.get(rule.productId)?.toString() ?? "0",
      isLow: (quantities.get(rule.productId) ?? new Prisma.Decimal(0)).lte(rule.minimumQuantity),
    })) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load reorder rules" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "A reorder rule is required" }, { status: 400 });
  const payload = body as Record<string, unknown>;
  const productId = typeof payload.productId === "string" ? payload.productId : "";
  const minimum = typeof payload.minimumQuantity === "string" ? payload.minimumQuantity : "";
  const target = typeof payload.targetQuantity === "string" ? payload.targetQuantity : "";
  if (!productId || productId.length > 128 || !/^\d{1,15}(?:\.\d{1,3})?$/.test(minimum) || !/^\d{1,15}(?:\.\d{1,3})?$/.test(target)) {
    return NextResponse.json({ error: "Provide a product, minimum quantity and target quantity using up to 3 decimal places." }, { status: 400 });
  }
  const minimumValue = new Prisma.Decimal(minimum);
  const targetValue = new Prisma.Decimal(target);
  if (minimumValue.isNegative() || !targetValue.gt(minimumValue)) {
    return NextResponse.json({ error: "Minimum must be zero or greater and target must be greater than minimum." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "products.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const product = await prisma.product.findFirst({
      where: { id: productId, organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true },
      select: { id: true },
    });
    if (!product) return NextResponse.json({ error: "Inventory-tracked product not found in this organization." }, { status: 404 });
    const rule = await prisma.$transaction(async tx => {
      const saved = await tx.inventoryReorderRule.upsert({
        where: { branchId_productId: { branchId: actor.branchId, productId } },
        create: { organizationId: actor.organizationId, branchId: actor.branchId, productId, minimumQuantity: minimumValue, targetQuantity: targetValue },
        update: { organizationId: actor.organizationId, minimumQuantity: minimumValue, targetQuantity: targetValue, active: true },
      });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "inventory.reorder_rule.saved", entityType: "InventoryReorderRule", entityId: saved.id,
        metadata: { productId, minimumQuantity: minimumValue.toString(), targetQuantity: targetValue.toString() },
      } });
      return saved;
    });
    return NextResponse.json({ rule: { id: rule.id, productId: rule.productId, minimumQuantity: rule.minimumQuantity.toString(), targetQuantity: rule.targetQuantity.toString() } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to save reorder rule" }, { status: 500 });
  }
}
