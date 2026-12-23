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

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; customerId: string }> }) {
  const { slug, branchId, customerId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "customers.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, organizationId: actor.organizationId },
      select: { id: true, customerCode: true, displayName: true, email: true, phone: true, address: true, notes: true, status: true, createdAt: true,
        sales: { orderBy: { createdAt: "desc" }, take: 50, select: { id: true, receiptNo: true, status: true, grandTotal: true, createdAt: true, branch: { select: { name: true } }, payments: { select: { method: true, amount: true } } } },
        loyaltyEntries: { orderBy: { createdAt: "desc" }, take: 100, select: { id: true, type: true, points: true, note: true, createdAt: true, sale: { select: { receiptNo: true } } } },
      },
    });
    if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    const balance = await prisma.loyaltyTransaction.aggregate({ where: { organizationId: actor.organizationId, customerId }, _sum: { points: true } });\n    const pointsBalance = balance._sum.points ?? 0;
    return NextResponse.json({ customer: { ...customer, createdAt: customer.createdAt.toISOString(), sales: customer.sales.map(s => ({ ...s, grandTotal: s.grandTotal.toString(), createdAt: s.createdAt.toISOString(), payments: s.payments.map(p => ({ ...p, amount: p.amount.toString() })) })), loyaltyEntries: customer.loyaltyEntries.map(entry => ({ ...entry, createdAt: entry.createdAt.toISOString() })), pointsBalance } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load customer profile" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; customerId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, customerId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Customer updates are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  const displayName = typeof p.displayName === "string" ? p.displayName.trim() : "";
  const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
  const phone = typeof p.phone === "string" ? p.phone.trim() : "";
  const address = typeof p.address === "string" ? p.address.trim() : "";
  const notes = typeof p.notes === "string" ? p.notes.trim() : "";
  if (!displayName || displayName.length > 160 || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || phone.length > 40 || address.length > 500 || notes.length > 1000) return NextResponse.json({ error: "Check customer name and contact details." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "customers.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const updated = await tx.customer.updateMany({ where: { id: customerId, organizationId: actor.organizationId }, data: { displayName, email: email || null, phone: phone || null, address: address || null, notes: notes || null } });
      if (updated.count !== 1) throw new Error("CUSTOMER_NOT_FOUND");
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { id: true, customerCode: true, displayName: true, email: true, phone: true, address: true, notes: true } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "customer.updated", entityType: "Customer", entityId: customer.id, metadata: { customerCode: customer.customerCode } } });
      return customer;
    });
    return NextResponse.json({ customer: result });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message === "CUSTOMER_NOT_FOUND") return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    return NextResponse.json({ error: "Unable to update customer" }, { status: 500 });
  }
}
