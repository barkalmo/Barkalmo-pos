import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { hashSessionToken } from "@/lib/auth/session";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ slug: string; branchId: string; deviceId: string }> };

async function authorisedDevice(slug: string, branchId: string, deviceId: string) {
  const actor = await requireOrganizationBranchContext(slug, branchId);
  if (!hasPermission(actor.permissions, "devices.manage")) {
    return { response: NextResponse.json({ error: "Device management permission required." }, { status: 403 }) };
  }
  const device = await prisma.device.findFirst({
    where: { id: deviceId, organizationId: actor.organizationId, branchId: actor.branchId, status: "ACTIVE" },
    select: { id: true, name: true, status: true },
  });
  if (!device) return { response: NextResponse.json({ error: "Active device not found in this branch." }, { status: 404 }) };
  return { actor, device };
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
  const { slug, branchId, deviceId } = await params;
  try {
    const result = await authorisedDevice(slug, branchId, deviceId);
    if ("response" in result) return result.response;
    const credentials = await prisma.offlineDeviceCredential.findMany({
      where: {
        organizationId: result.actor.organizationId,
        branchId: result.actor.branchId,
        deviceId: result.device.id,
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, lastUsedAt: true, revokedAt: true },
    });
    return NextResponse.json({
      device: result.device,
      credentials: credentials.map(item => ({ ...item, status: item.revokedAt ? "REVOKED" : "ACTIVE" })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load offline device pairing status." }, { status: 500 });
  }
}

/** Rotate the device's pairing token. The plaintext token is returned once and never stored. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId, deviceId } = await params;
  try {
    const result = await authorisedDevice(slug, branchId, deviceId);
    if ("response" in result) return result.response;
    const pairingToken = randomBytes(32).toString("base64url");
    const credential = await prisma.$transaction(async tx => {
      await tx.offlineDeviceCredential.updateMany({
        where: {
          organizationId: result.actor.organizationId,
          branchId: result.actor.branchId,
          deviceId: result.device.id,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      const created = await tx.offlineDeviceCredential.create({
        data: {
          organizationId: result.actor.organizationId,
          branchId: result.actor.branchId,
          deviceId: result.device.id,
          tokenHash: hashSessionToken(pairingToken),
          createdById: result.actor.userId,
        },
        select: { id: true, createdAt: true },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: result.actor.organizationId,
          branchId: result.actor.branchId,
          actorUserId: result.actor.userId,
          action: "device.offline_pairing.rotated",
          entityType: "Device",
          entityId: result.device.id,
          metadata: { credentialId: created.id },
        },
      });
      return created;
    });
    return NextResponse.json({
      credentialId: credential.id,
      pairingToken,
      createdAt: credential.createdAt,
      message: "Copy this token into the branch installer now. It will not be shown again.",
    }, { status: 201, headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to create offline device pairing." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId, deviceId } = await params;
  try {
    const result = await authorisedDevice(slug, branchId, deviceId);
    if ("response" in result) return result.response;
    const revokedAt = new Date();
    const revoked = await prisma.offlineDeviceCredential.updateMany({
      where: {
        organizationId: result.actor.organizationId,
        branchId: result.actor.branchId,
        deviceId: result.device.id,
        revokedAt: null,
      },
      data: { revokedAt },
    });
    await prisma.auditEvent.create({
      data: {
        organizationId: result.actor.organizationId,
        branchId: result.actor.branchId,
        actorUserId: result.actor.userId,
        action: "device.offline_pairing.revoked",
        entityType: "Device",
        entityId: result.device.id,
        metadata: { revokedCount: revoked.count },
      },
    });
    return NextResponse.json({ revokedCount: revoked.count });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to revoke offline device pairing." }, { status: 500 });
  }
}
