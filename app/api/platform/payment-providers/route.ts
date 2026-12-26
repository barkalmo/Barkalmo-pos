import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const PROVIDERS = ["MPESA", "PAYSTACK"] as const;

function fail(error: unknown) {
  if (error instanceof PlatformAdminError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unable to manage platform payment providers." }, { status: 500 });
}

export async function GET() {
  try {
    await requirePlatformAdmin();
    const rows = await prisma.platformPaymentProvider.findMany({ orderBy: { provider: "asc" } });
    const byProvider = new Map(rows.map(row => [row.provider, row]));
    return NextResponse.json({
      providers: PROVIDERS.map(provider => {
        const row = byProvider.get(provider);
        return { provider, enabled: row?.enabled ?? true, updatedAt: row?.updatedAt ?? null };
      }),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export async function PUT(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
  }

  const provider = payload.provider;
  const enabled = payload.enabled;
  if (!PROVIDERS.includes(provider as (typeof PROVIDERS)[number]) || typeof enabled !== "boolean") {
    return NextResponse.json({ error: "Choose a supported provider and enabled state." }, { status: 400 });
  }

  try {
    const actor = await requirePlatformAdmin();
    const saved = await prisma.platformPaymentProvider.upsert({
      where: { provider: provider as string },
      create: { provider: provider as string, enabled, updatedById: actor.userId },
      update: { enabled, updatedById: actor.userId },
    });
    await prisma.platformAdminAuditEvent.create({
      data: {
        actorUserId: actor.userId,
        action: "platform.payment_provider.availability_changed",
        entityType: "PlatformPaymentProvider",
        entityId: saved.provider,
        metadata: { provider: saved.provider, enabled: saved.enabled },
      },
    });
    return NextResponse.json({ provider: saved.provider, enabled: saved.enabled, updatedAt: saved.updatedAt });
  } catch (error) {
    return fail(error);
  }
}
