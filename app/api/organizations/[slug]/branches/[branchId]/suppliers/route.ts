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
    if (!hasPermission(actor.permissions, "purchasing.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const suppliers = await prisma.supplier.findMany({
      where: { organizationId: actor.organizationId, status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, contactName: true, email: true, phone: true, taxNumber: true, address: true, notes: true },
    });
    return NextResponse.json({ suppliers });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load suppliers" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Supplier details are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  const name = typeof p.name === "string" ? p.name.trim() : "";
  const contactName = typeof p.contactName === "string" ? p.contactName.trim() : "";
  const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
  const phone = typeof p.phone === "string" ? p.phone.trim() : "";
  const taxNumber = typeof p.taxNumber === "string" ? p.taxNumber.trim() : "";
  const address = typeof p.address === "string" ? p.address.trim() : "";
  const notes = typeof p.notes === "string" ? p.notes.trim() : "";
  if (!name || name.length > 160 || contactName.length > 160 || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || phone.length > 40 || taxNumber.length > 80 || address.length > 500 || notes.length > 1000) {
    return NextResponse.json({ error: "Check supplier name and contact details." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "purchasing.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const supplier = await prisma.$transaction(async tx => {
      const created = await tx.supplier.create({
        data: { organizationId: actor.organizationId, name, contactName: contactName || null, email: email || null, phone: phone || null, taxNumber: taxNumber || null, address: address || null, notes: notes || null },
        select: { id: true, name: true, contactName: true, email: true, phone: true, taxNumber: true, address: true, notes: true },
      });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "supplier.created", entityType: "Supplier", entityId: created.id, metadata: { name: created.name } } });
      return created;
    });
    return NextResponse.json({ supplier }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to create supplier" }, { status: 500 });
  }
}
