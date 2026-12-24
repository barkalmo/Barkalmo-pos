import { NextRequest, NextResponse } from "next/server";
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

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; customerId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, customerId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Loyalty adjustment is required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  if (!Number.isInteger(p.points) || Number(p.points) === 0 || Math.abs(Number(p.points)) > 1000000 || typeof p.note !== "string" || !p.note.trim() || p.note.trim().length > 300 || typeof p.idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(p.idempotencyKey)) return NextResponse.json({ error: "Enter a non-zero points adjustment, reason and unique request key." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "customers.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const customer = await tx.customer.findFirst({ where: { id: customerId, organizationId: actor.organizationId, status: "ACTIVE" }, select: { id: true, customerCode: true } });
      if (!customer) throw new Error("CUSTOMER_NOT_FOUND");
      const duplicate = await tx.loyaltyTransaction.findUnique({ where: { organizationId_idempotencyKey: { organizationId: actor.organizationId, idempotencyKey: p.idempotencyKey as string } }, select: { id: true } });
      if (duplicate) throw new Error("DUPLICATE_REQUEST");
      const balance = await tx.loyaltyTransaction.aggregate({ where: { organizationId: actor.organizationId, customerId }, _sum: { points: true } });
      const nextBalance = (balance._sum.points ?? 0) + Number(p.points);
      if (nextBalance < 0) throw new Error("INSUFFICIENT_POINTS");
      const entry = await tx.loyaltyTransaction.create({ data: { organizationId: actor.organizationId, customerId, type: "ADJUSTMENT", points: Number(p.points), note: (p.note as string).trim(), idempotencyKey: p.idempotencyKey as string }, select: { id: true, points: true, note: true, createdAt: true } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "loyalty.points.adjusted", entityType: "Customer", entityId: customerId, metadata: { customerCode: customer.customerCode, points: entry.points, reason: entry.note, balanceAfter: nextBalance } } });
      return { entry, pointsBalance: nextBalance };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ transaction: { ...result.entry, createdAt: result.entry.createdAt.toISOString() }, pointsBalance: result.pointsBalance }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message === "CUSTOMER_NOT_FOUND") return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    if (error instanceof Error && error.message === "DUPLICATE_REQUEST") return NextResponse.json({ error: "This points adjustment was already submitted." }, { status: 409 });
    if (error instanceof Error && error.message === "INSUFFICIENT_POINTS") return NextResponse.json({ error: "The adjustment would make the points balance negative." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Points changed concurrently. Refresh and retry." }, { status: 409 });
    return NextResponse.json({ error: "Unable to post loyalty adjustment" }, { status: 500 });
  }
}
