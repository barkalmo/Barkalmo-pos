import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { requireOrganizationBranchContext, OrganizationContextError } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";
import { recordManualInventoryMovement } from "@/lib/domain/inventory";

export const runtime = "nodejs";

const MOVEMENT_TYPES = new Set([
  "OPENING",
  "RECEIPT",
  "ADJUSTMENT_IN",
  "ADJUSTMENT_OUT",
  "COUNT_VARIANCE",
]);

function originIsAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const [products, movements] = await Promise.all([
      prisma.product.findMany({
        where: { organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true },
        orderBy: { name: "asc" },
        select: {
          id: true, name: true, sku: true, unitOfMeasure: true, quantityScale: true,
          inventory: { where: { branchId: actor.branchId }, select: { quantity: true } },
        },
      }),
      prisma.inventoryMovement.findMany({
        where: { organizationId: actor.organizationId, branchId: actor.branchId },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: {
          id: true, type: true, quantity: true, unitCost: true, note: true, createdAt: true,
          product: { select: { id: true, name: true, sku: true, unitOfMeasure: true } },
          actor: { select: { displayName: true } },
        },
      }),
    ]);

    return NextResponse.json({
      branchId: actor.branchId,
      products: products.map((product) => ({
        id: product.id, name: product.name, sku: product.sku,
        unitOfMeasure: product.unitOfMeasure, quantityScale: product.quantityScale,
        quantity: product.inventory[0]?.quantity.toString() ?? "0",
      })),
      movements: movements.map((movement) => ({
        id: movement.id, type: movement.type, quantity: movement.quantity.toString(),
        unitCost: movement.unitCost?.toString() ?? null, note: movement.note,
        createdAt: movement.createdAt.toISOString(), product: movement.product,
        actorName: movement.actor?.displayName ?? "System",
      })),
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load branch inventory" }, { status: 500 });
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
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  if (
    typeof payload.productId !== "string" ||
    typeof payload.type !== "string" ||
    !MOVEMENT_TYPES.has(payload.type) ||
    typeof payload.quantity !== "string" ||
    typeof payload.idempotencyKey !== "string" ||
    payload.idempotencyKey.trim().length === 0 ||
    payload.idempotencyKey.length > 128 ||
    (payload.unitCost !== undefined && typeof payload.unitCost !== "string") ||
    (payload.note !== undefined && (typeof payload.note !== "string" || payload.note.length > 500))
  ) {
    return NextResponse.json({ error: "Invalid inventory movement details" }, { status: 400 });
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    const movement = await recordManualInventoryMovement(
      {
        userId: actor.userId,
        organizationId: actor.organizationId,
        branchId: actor.branchId,
      },
      {
        productId: payload.productId,
        type: payload.type as
          | "OPENING"
          | "RECEIPT"
          | "ADJUSTMENT_IN"
          | "ADJUSTMENT_OUT"
          | "COUNT_VARIANCE",
        quantity: payload.quantity,
        unitCost: payload.unitCost as string | undefined,
        idempotencyKey: payload.idempotencyKey,
        note: payload.note as string | undefined,
      },
    );

    return NextResponse.json({
      movement: {
        id: movement.id,
        productId: movement.productId,
        branchId: movement.branchId,
        type: movement.type,
        quantity: movement.quantity.toString(),
        unitCost: movement.unitCost?.toString() ?? null,
        createdAt: movement.createdAt.toISOString(),
      },
    }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof Error) {
      const message = error.message;
      if (message.includes("Permission denied") || message.includes("access denied") || message.includes("membership")) {
        return NextResponse.json({ error: message }, { status: 403 });
      }
      if (message.includes("not found")) {
        return NextResponse.json({ error: message }, { status: 404 });
      }
      if (
        message.includes("Quantity") ||
        message.includes("quantity") ||
        message.includes("Unit cost") ||
        message.includes("idempotency key") ||
        message.includes("cannot be zero") ||
        message.includes("must be positive")
      ) {
        return NextResponse.json({ error: message }, { status: 400 });
      }
      if (
        message.includes("negative") ||
        message.includes("already used") ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === "P2034" || error.code === "P2002"))
      ) {
        return NextResponse.json(
          { error: "Inventory changed concurrently or the idempotency key conflicts. Retry with the same key." },
          { status: 409 },
        );
      }
    }

    return NextResponse.json(
      { error: "Unable to record inventory movement" },
      { status: 500 },
    );
  }
}
