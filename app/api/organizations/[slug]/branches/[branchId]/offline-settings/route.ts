import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { validateLanServerUrl } from "@/lib/offline/lan-transport";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const modes = new Set(["DEVICE", "BRANCH_LAN", "HYBRID"]);

type RouteContext = { params: Promise<{ slug: string; branchId: string }> };

export async function GET(_request: NextRequest, { params }: RouteContext) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.read") && !hasPermission(actor.permissions, "devices.manage")) {
      return NextResponse.json({ error: "Device permission required." }, { status: 403 });
    }
    const configuration = await prisma.branchOfflineConfiguration.findUnique({
      where: { organizationId_branchId: { organizationId: actor.organizationId, branchId: actor.branchId } },
      select: { enabled: true, storageMode: true, branchServerUrl: true, updatedAt: true },
    });
    return NextResponse.json({
      scope: { organizationId: actor.organizationId, branchId: actor.branchId },
      configuration: configuration ?? { enabled: false, storageMode: "DEVICE", branchServerUrl: null, updatedAt: null },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load branch offline settings." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: RouteContext) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Offline settings are required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const enabled = input.enabled;
  const storageMode = input.storageMode;
  const rawUrl = input.branchServerUrl;
  if (typeof enabled !== "boolean" || typeof storageMode !== "string" || !modes.has(storageMode) ||
      (rawUrl !== null && rawUrl !== undefined && typeof rawUrl !== "string")) {
    return NextResponse.json({ error: "Provide a valid enabled flag, storage mode and optional LAN server URL." }, { status: 400 });
  }
  const branchServerUrl = typeof rawUrl === "string" && rawUrl.trim() ? rawUrl.trim() : null;
  if (enabled && storageMode !== "DEVICE" && !branchServerUrl) {
    return NextResponse.json({ error: "A secure branch LAN server URL is required for this storage mode." }, { status: 400 });
  }
  if (branchServerUrl) {
    try { validateLanServerUrl(branchServerUrl); }
    catch { return NextResponse.json({ error: "The branch server must use HTTPS on a private LAN address or local hostname." }, { status: 400 }); }
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "devices.manage")) return NextResponse.json({ error: "Device management permission required." }, { status: 403 });
    const configuration = await prisma.$transaction(async tx => {
      const saved = await tx.branchOfflineConfiguration.upsert({
        where: { organizationId_branchId: { organizationId: actor.organizationId, branchId: actor.branchId } },
        create: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          enabled,
          storageMode,
          branchServerUrl,
          updatedById: actor.userId,
        },
        update: { enabled, storageMode, branchServerUrl, updatedById: actor.userId },
        select: { enabled: true, storageMode: true, branchServerUrl: true, updatedAt: true },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "branch.offline_configuration.updated",
          entityType: "BranchOfflineConfiguration",
          metadata: { enabled, storageMode, branchServerConfigured: Boolean(branchServerUrl) },
        },
      });
      return saved;
    });
    return NextResponse.json({ configuration }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to save branch offline settings." }, { status: 500 });
  }
}
