import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

async function getActor(slug: string) {
  const session = await getCurrentSession();
  if (!session) return { error: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  const organization = await prisma.organization.findFirst({ where: { slug, status: "ACTIVE" }, select: { id: true, name: true, slug: true, status: true, currencyCode: true, timeZone: true, createdAt: true, updatedAt: true } });
  if (!organization) return { error: NextResponse.json({ error: "Organisation not found" }, { status: 404 }) };
  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const membership = platformAdmin ? null : await prisma.membership.findFirst({
    where: { organizationId: organization.id, userId: session.user.id, status: "ACTIVE", startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    include: {
      roles: {
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: { select: { code: true } } },
              },
            },
          },
        },
      },
    },
  });
  if ((!membership && !platformAdmin) || membership?.roles.some(({ role }) => role.organizationId !== organization.id)) {
    return { error: NextResponse.json({ error: "Active organisation membership required" }, { status: 403 }) };
  }
  const permissions = platformAdmin ? ["*"] : (membership?.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.code)) ?? []);
  return { session, organization, permissions };
}

function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || request.nextUrl.protocol.replace(/:$/, "");
    return !!host && new URL(origin).origin === `${proto}://${host}`;
  } catch { return false; }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const actor = await getActor(slug);
    if ("error" in actor) return actor.error;
    if (!hasPermission(actor.permissions, "organization.read") && !hasPermission(actor.permissions, "organization.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    return NextResponse.json({ organization: actor.organization, canManage: hasPermission(actor.permissions, "organization.manage") });
  } catch {
    return NextResponse.json({ error: "Unable to load organisation settings" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "A settings object is required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : undefined;
  const currencyCode = typeof input.currencyCode === "string" ? input.currencyCode.trim().toUpperCase() : undefined;
  const timeZone = typeof input.timeZone === "string" ? input.timeZone.trim() : undefined;
  if (name !== undefined && (name.length < 2 || name.length > 120)) return NextResponse.json({ error: "Organisation name must be between 2 and 120 characters." }, { status: 400 });
  if (currencyCode !== undefined && !/^[A-Z]{3}$/.test(currencyCode)) return NextResponse.json({ error: "Currency must be a three-letter ISO 4217 code, such as KES or USD." }, { status: 400 });
  if (timeZone !== undefined) {
    if (!timeZone || timeZone.length > 80) return NextResponse.json({ error: "Enter a valid IANA time zone, such as Africa/Nairobi." }, { status: 400 });
    try { new Intl.DateTimeFormat("en", { timeZone }).format(new Date()); }
    catch { return NextResponse.json({ error: "Enter a valid IANA time zone, such as Africa/Nairobi." }, { status: 400 }); }
  }
  if (name === undefined && currencyCode === undefined && timeZone === undefined) return NextResponse.json({ error: "Provide at least one setting to update." }, { status: 400 });
  try {
    const actor = await getActor(slug);
    if ("error" in actor) return actor.error;
    if (!hasPermission(actor.permissions, "organization.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const organization = await prisma.$transaction(async (tx) => {
      const updated = await tx.organization.update({
        where: { id: actor.organization.id }, data: { ...(name !== undefined ? { name } : {}), ...(currencyCode !== undefined ? { currencyCode } : {}), ...(timeZone !== undefined ? { timeZone } : {}) },
        select: { id: true, name: true, slug: true, status: true, currencyCode: true, timeZone: true, createdAt: true, updatedAt: true },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organization.id, actorUserId: actor.session.user.id,
          action: "organization.settings.updated", entityType: "Organization", entityId: actor.organization.id,
          metadata: { ...(name !== undefined ? { previousName: actor.organization.name, name } : {}), ...(currencyCode !== undefined ? { currencyCode } : {}), ...(timeZone !== undefined ? { timeZone } : {}) },
        },
      });
      return updated;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ organization });
  } catch {
    return NextResponse.json({ error: "Unable to update organisation profile" }, { status: 500 });
  }
}
