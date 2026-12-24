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

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "customers.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const program = await prisma.loyaltyProgram.findUnique({ where: { organizationId: actor.organizationId }, select: { enabled: true, earnPointsPerCurrency: true, redemptionValuePerPoint: true, minimumRedemptionPoints: true } });
    return NextResponse.json({ program: program ? { ...program, earnPointsPerCurrency: program.earnPointsPerCurrency.toString(), redemptionValuePerPoint: program.redemptionValuePerPoint.toString() } : { enabled: false, earnPointsPerCurrency: "1", redemptionValuePerPoint: "0.01", minimumRedemptionPoints: 100 } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load loyalty settings" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Loyalty settings are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  if (typeof p.enabled !== "boolean" || typeof p.earnPointsPerCurrency !== "string" || typeof p.redemptionValuePerPoint !== "string" || !/^\d{1,6}(?:\.\d{1,4})?$/.test(p.earnPointsPerCurrency) || !/^\d{1,6}(?:\.\d{1,4})?$/.test(p.redemptionValuePerPoint) || !Number.isInteger(p.minimumRedemptionPoints) || Number(p.minimumRedemptionPoints) < 1 || Number(p.minimumRedemptionPoints) > 10000000) return NextResponse.json({ error: "Enter valid positive earning and redemption rates and a minimum points threshold." }, { status: 400 });
  const earn = new Prisma.Decimal(p.earnPointsPerCurrency), redemption = new Prisma.Decimal(p.redemptionValuePerPoint);
  if (!earn.isPositive() || !redemption.isPositive() || earn.greaterThan(10000) || redemption.greaterThan(10000)) return NextResponse.json({ error: "Loyalty rates must be greater than zero and no more than 10,000." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "customers.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const program = await prisma.$transaction(async tx => {
      const saved = await tx.loyaltyProgram.upsert({ where: { organizationId: actor.organizationId }, create: { organizationId: actor.organizationId, enabled: p.enabled as boolean, earnPointsPerCurrency: earn, redemptionValuePerPoint: redemption, minimumRedemptionPoints: Number(p.minimumRedemptionPoints) }, update: { enabled: p.enabled as boolean, earnPointsPerCurrency: earn, redemptionValuePerPoint: redemption, minimumRedemptionPoints: Number(p.minimumRedemptionPoints) } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "loyalty.program.updated", entityType: "LoyaltyProgram", entityId: saved.id, metadata: { enabled: saved.enabled, earnPointsPerCurrency: saved.earnPointsPerCurrency.toString(), redemptionValuePerPoint: saved.redemptionValuePerPoint.toString(), minimumRedemptionPoints: saved.minimumRedemptionPoints } } });
      return saved;
    });
    return NextResponse.json({ program: { enabled: program.enabled, earnPointsPerCurrency: program.earnPointsPerCurrency.toString(), redemptionValuePerPoint: program.redemptionValuePerPoint.toString(), minimumRedemptionPoints: program.minimumRedemptionPoints } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to save loyalty settings" }, { status: 500 });
  }
}
