import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const statuses = ["ACTIVE", "INACTIVE", "REVOKED"] as const;
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.read") && !hasPermission(actor.permissions, "devices.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const devices = await prisma.device.findMany({ where: { organizationId: actor.organizationId, branchId: actor.branchId }, orderBy: { createdAt: "desc" } });
    return NextResponse.json({ devices: devices.map(d=>({ ...d, lastSeenAt: d.lastSeenAt?.toISOString() ?? null, createdAt: d.createdAt.toISOString() })), canManage: hasPermission(actor.permissions, "devices.manage") });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load devices" }, { status: 500 });
  }
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const deviceType = typeof body.deviceType === "string" ? body.deviceType.trim().toUpperCase() : "";
    const serialNumber = typeof body.serialNumber === "string" ? body.serialNumber.trim() : "";
    if (name.length < 2 || name.length > 100 || !/^[A-Z_]{2,40}$/.test(deviceType) || serialNumber.length > 120) return NextResponse.json({ error: "Provide a device name, type and optional serial number." }, { status: 400 });
    const device = await prisma.device.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, name, deviceType, serialNumber: serialNumber || null, registeredById: actor.userId } });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "device.registered", entityType: "Device", entityId: device.id, metadata: { name, deviceType, serialNumber: serialNumber || null } } });
    return NextResponse.json({ device }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return NextResponse.json({ error: "That serial number is already registered in this organisation." }, { status: 409 });
    return NextResponse.json({ error: "Unable to register device" }, { status: 500 });
  }
}
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const id = typeof body.id === "string" ? body.id : "";
    const status = body.status;
    if (!id || !statuses.includes(status as typeof statuses[number])) return NextResponse.json({ error: "Select a device and valid status." }, { status: 400 });
    const changed = await prisma.device.updateMany({ where: { id, organizationId: actor.organizationId, branchId: actor.branchId }, data: { status: status as typeof statuses[number] } });
    if (!changed.count) return NextResponse.json({ error: "Device not found in this branch." }, { status: 404 });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "device.status.changed", entityType: "Device", entityId: id, metadata: { status: status as typeof statuses[number] } } });
    return NextResponse.json({ updated: true });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to update device" }, { status: 500 });
  }
}
