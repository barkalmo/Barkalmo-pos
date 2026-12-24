import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!secret || !supplied) return false;
  const expectedBytes = Buffer.from(secret);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

/**
 * Releases expired unpaid online-order reservations.
 * The operation is safe to retry: only ACTIVE reservations on CONFIRMED,
 * unpaid orders are eligible, and each order is updated transactionally.
 */
export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  try {
    const expired = await prisma.onlineStockReservation.findMany({
      where: {
        status: "ACTIVE",
        expiresAt: { lte: now },
        order: { status: "CONFIRMED", paymentStatus: "PENDING" },
      },
      distinct: ["orderId"],
      orderBy: { expiresAt: "asc" },
      take: 100,
      select: { orderId: true },
    });

    let cancelledOrders = 0;
    let releasedReservations = 0;
    for (const { orderId } of expired) {
      try {
        const result = await prisma.$transaction(async (tx) => {
          const order = await tx.onlineOrder.findFirst({
            where: {
              id: orderId,
              status: "CONFIRMED",
              paymentStatus: "PENDING",
              stockReservations: { some: { status: "ACTIVE", expiresAt: { lte: now } } },
            },
            select: { id: true, organizationId: true, branchId: true },
          });
          if (!order) return { cancelled: false, released: 0 };

          const released = await tx.onlineStockReservation.updateMany({
            where: { orderId, organizationId: order.organizationId, status: "ACTIVE", expiresAt: { lte: now } },
            data: { status: "RELEASED", releasedAt: now },
          });
          if (released.count === 0) return { cancelled: false, released: 0 };

          const cancelled = await tx.onlineOrder.updateMany({
            where: { id: orderId, organizationId: order.organizationId, status: "CONFIRMED", paymentStatus: "PENDING" },
            data: { status: "CANCELLED" },
          });
          if (cancelled.count !== 1) throw new Error("ORDER_EXPIRY_CONFLICT");

          await tx.auditEvent.create({
            data: {
              organizationId: order.organizationId,
              branchId: order.branchId,
              action: "online_order.reservation_expired",
              entityType: "OnlineOrder",
              entityId: order.id,
              metadata: { releasedReservations: released.count, expiredAt: now.toISOString() },
            },
          });
          return { cancelled: true, released: released.count };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

        if (result.cancelled) {
          cancelledOrders += 1;
          releasedReservations += result.released;
        }
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") continue;
        throw error;
      }
    }

    return NextResponse.json({
      processed: expired.length,
      cancelledOrders,
      releasedReservations,
      hasMore: expired.length === 100,
      timestamp: now.toISOString(),
    });
  } catch {
    return NextResponse.json({ error: "Unable to expire online-order reservations." }, { status: 500 });
  }
}
