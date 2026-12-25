import { InventoryMovementType, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/domain/access-control";

export type InventoryActorContext = {
  userId: string;
  organizationId: string;
  branchId: string;
};

export type ManualInventoryMovementInput = {
  productId: string;
  type: "OPENING" | "RECEIPT" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT" | "COUNT_VARIANCE";
  quantity: string;
  unitCost?: string;
  idempotencyKey: string;
  note?: string;
};

const INCREASING_TYPES = new Set(["OPENING", "RECEIPT", "ADJUSTMENT_IN"]);
const DECREASING_TYPES = new Set(["ADJUSTMENT_OUT"]);

function parseQuantity(value: string): Prisma.Decimal {
  if (!/^-?\d+(?:\.\d{1,3})?$/.test(value)) {
    throw new Error("Quantity must be a decimal with up to 3 places");
  }
  const parsed = new Prisma.Decimal(value);
  if (parsed.isZero()) throw new Error("Quantity cannot be zero");
  return parsed;
}

export async function recordManualInventoryMovement(
  actor: InventoryActorContext,
  input: ManualInventoryMovementInput,
) {
  if (!actor.userId || !actor.organizationId || !actor.branchId) {
    throw new Error("A verified organization, user and branch context is required");
  }
  if (!input.idempotencyKey.trim() || input.idempotencyKey.length > 128) {
    throw new Error("A valid idempotency key is required");
  }

  const quantity = parseQuantity(input.quantity);
  if (INCREASING_TYPES.has(input.type) && quantity.isNegative()) {
    throw new Error("Inbound movement quantity must be positive");
  }
  if (DECREASING_TYPES.has(input.type) && !quantity.isPositive()) {
    throw new Error("Outbound movement quantity must be positive");
  }
  if (input.unitCost !== undefined && !/^\d+(?:\.\d{1,2})?$/.test(input.unitCost)) {
    throw new Error("Unit cost must be a decimal with up to 2 places");
  }
  const unitCost = input.unitCost === undefined ? null : new Prisma.Decimal(input.unitCost);

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const membership = await tx.membership.findFirst({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        status: "ACTIVE",
        startsAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        user: { select: { status: true } },
        branches: { select: { branchId: true } },
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: { select: { code: true } } } },
              },
            },
          },
        },
      },
    });

    if (!membership || membership.user.status !== "ACTIVE") {
      throw new Error("Active organization membership is required");
    }
    if (!membership.branches.some((assignment) => assignment.branchId === actor.branchId)) {
      throw new Error("Branch access denied");
    }
    if (membership.roles.some((assignment) => assignment.role.organizationId !== actor.organizationId)) {
      throw new Error("Cross-organization role assignment detected");
    }

    const grants = membership.roles.flatMap((assignment) =>
      assignment.role.permissions.map((grant) => grant.permission.code),
    );
    if (!hasPermission(grants, "inventory.movement.create")) {
      throw new Error("Permission denied: inventory.movement.create");
    }

    const [branch, product] = await Promise.all([
      tx.branch.findFirst({
        where: {
          id: actor.branchId,
          organizationId: actor.organizationId,
          status: "ACTIVE",
        },
        select: { id: true },
      }),
      tx.product.findFirst({
        where: {
          id: input.productId,
          organizationId: actor.organizationId,
          status: "ACTIVE",
          trackInventory: true,
        },
        select: { id: true },
      }),
    ]);
    if (!branch) throw new Error("Branch not found in this organization");
    if (!product) throw new Error("Active inventory-tracked product not found in this organization");

    const signedQuantity = INCREASING_TYPES.has(input.type)
      ? quantity
      : DECREASING_TYPES.has(input.type)
        ? quantity.negated()
        : quantity;

    const existing = await tx.inventoryMovement.findFirst({
      where: {
        organizationId: actor.organizationId,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (existing) {
      if (
        existing.branchId !== actor.branchId ||
        existing.productId !== input.productId ||
        existing.type !== input.type ||
        !existing.quantity.equals(signedQuantity)
      ) {
        throw new Error("Idempotency key was already used for a different movement");
      }
      return existing;
    }

    const current = await tx.inventoryBalance.findUnique({
      where: {
        branchId_productId: {
          branchId: actor.branchId,
          productId: input.productId,
        },
      },
    });
    const currentQuantity = current?.quantity ?? new Prisma.Decimal(0);
    const nextQuantity = currentQuantity.plus(signedQuantity);
    if (nextQuantity.isNegative()) {
      throw new Error("Movement would make branch stock negative");
    }

    const movement = await tx.inventoryMovement.create({
      data: {
        organizationId: actor.organizationId,
        branchId: actor.branchId,
        productId: input.productId,
        actorUserId: actor.userId,
        type: input.type as InventoryMovementType,
        quantity: signedQuantity,
        unitCost,
        idempotencyKey: input.idempotencyKey,
        note: input.note?.trim() || null,
      },
    });

    if (signedQuantity.isPositive()) {
      const lot = await tx.inventoryLot.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, productId: input.productId,
          lotCode: "MANUAL-" + movement.id, receivedQuantity: signedQuantity,
          remainingQuantity: signedQuantity, unitCost,
        },
        select: { id: true },
      });
      await tx.inventoryLotAllocation.create({
        data: { lotId: lot.id, inventoryMovementId: movement.id, quantity: signedQuantity },
      });
    } else {
      let outstanding = signedQuantity.abs();
      const lots = await tx.inventoryLot.findMany({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, productId: input.productId, remainingQuantity: { gt: 0 } },
        orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
        select: { id: true, remainingQuantity: true },
      });
      const allocations: { lotId: string; quantity: Prisma.Decimal }[] = [];
      for (const lot of lots) {
        if (!outstanding.isPositive()) break;
        const take = Prisma.Decimal.min(outstanding, lot.remainingQuantity);
        const changed = await tx.inventoryLot.updateMany({
          where: { id: lot.id, remainingQuantity: { gte: take } },
          data: { remainingQuantity: { decrement: take } },
        });
        if (changed.count !== 1) throw new Error("Lot stock changed during inventory adjustment; retry.");
        allocations.push({ lotId: lot.id, quantity: take });
        outstanding = outstanding.minus(take);
      }
      if (outstanding.isPositive()) throw new Error("Lot quantities do not reconcile with the branch stock balance.");
      await tx.inventoryLotAllocation.createMany({
        data: allocations.map(item => ({ lotId: item.lotId, quantity: item.quantity, inventoryMovementId: movement.id })),
      });
    }

    await tx.inventoryBalance.upsert({
      where: {
        branchId_productId: {
          branchId: actor.branchId,
          productId: input.productId,
        },
      },
      create: {
        branchId: actor.branchId,
        productId: input.productId,
        quantity: nextQuantity,
      },
      update: { quantity: nextQuantity },
    });

    await tx.auditEvent.create({
      data: {
        organizationId: actor.organizationId,
        branchId: actor.branchId,
        actorUserId: actor.userId,
        action: "inventory.movement.recorded",
        entityType: "InventoryMovement",
        entityId: movement.id,
        metadata: {
          productId: input.productId,
          movementType: input.type,
          quantity: signedQuantity.toString(),
          resultingBalance: nextQuantity.toString(),
        },
      },
    });

    return movement;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
