import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { getCurrentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }
  try {
    const actor = await requirePlatformAdmin();
    const current = await getCurrentSession();
    const { sessionId } = await params;
    if (!sessionId || sessionId.length > 128) {
      return NextResponse.json({ error: "A valid session is required." }, { status: 400 });
    }
    if (current?.id === sessionId) {
      return NextResponse.json({ error: "You cannot revoke the session currently in use. Sign out normally instead." }, { status: 409 });
    }
    const result = await prisma.$transaction(async tx => {
      const target = await tx.authSession.findFirst({
        where: { id: sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, userId: true },
      });
      if (!target) return false;
      const changed = await tx.authSession.updateMany({
        where: { id: target.id, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (changed.count !== 1) return false;
      await tx.platformSecurityEvent.create({
        data: {
          actorUserId: actor.userId,
          targetUserId: target.userId,
          sessionId: target.id,
          action: "SESSION_REVOKED",
          metadata: { reason: "Revoked by platform administrator" },
        },
      });
      return true;
    }, { isolationLevel: "Serializable" });
    if (!result) return NextResponse.json({ error: "The session is no longer active or could not be found." }, { status: 404 });
    return NextResponse.json({ revoked: true, sessionId });
  } catch (error) {
    if (error instanceof PlatformAdminError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to revoke the selected session." }, { status: 500 });
  }
}
