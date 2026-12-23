import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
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
    const [customers, balances] = await Promise.all([
      prisma.customer.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE" }, orderBy: { displayName: "asc" }, take: 500, select: { id: true, customerCode: true, displayName: true, email: true, phone: true, address: true, notes: true, createdAt: true } }),
      prisma.loyaltyTransaction.groupBy({ by: ["customerId"], where: { organizationId: actor.organizationId }, _sum: { points: true } }),
    ]);
    const balanceMap = new Map(balances.map(item => [item.customerId, item._sum.points ?? 0]));
    return NextResponse.json({ customers: customers.map(customer => ({ ...customer, createdAt: customer.createdAt.toISOString(), pointsBalance: balanceMap.get(customer.id) ?? 0 })) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load customers" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Customer details are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  const displayName = typeof p.displayName === "string" ? p.displayName.trim() : "";
  const customerCode = typeof p.customerCode === "string" && p.customerCode.trim() ? p.customerCode.trim().toUpperCase() : `C-${randomUUID().slice(0, 8).toUpperCase()}`;
  const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
  const phone = typeof p.phone === "string" ? p.phone.trim() : "";
  const address = typeof p.address === "string" ? p.address.trim() : "";
  const notes = typeof p.notes === "string" ? p.notes.trim() : "";
  if (!displayName || displayName.length > 160 || !/^[A-Z0-9][A-Z0-9._/-]{1,39}$/.test(customerCode) || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || phone.length > 40 || address.length > 500 || notes.length > 1000) return NextResponse.json({ error: "Check customer name, code and contact details." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "customers.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const customer = await prisma.$transaction(async tx => {
      const created = await tx.customer.create({ data: { organizationId: actor.organizationId, customerCode, displayName, email: email || null, phone: phone || null, address: address || null, notes: notes || null }, select: { id: true, customerCode: true, displayName: true, email: true, phone: true, address: true, notes: true, createdAt: true } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "customer.created", entityType: "Customer", entityId: created.id, metadata: { customerCode, displayName } } });
      return created;
    });
    return NextResponse.json({ customer: { ...customer, createdAt: customer.createdAt.toISOString(), pointsBalance: 0 } }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return NextResponse.json({ error: "That customer code is already in use." }, { status: 409 });
    return NextResponse.json({ error: "Unable to create customer" }, { status: 500 });
  }
}
