import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { getCurrentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requirePlatformAdmin();
    const current = await getCurrentSession();
    const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
    const pageValue = /^\\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
    const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? Math.min(pageValue, 100000) : 1;
    const query = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
    const now = new Date();
    const where = {
      revokedAt: null,
      expiresAt: { gt: now },
      user: {
        status: "ACTIVE" as const,
        ...(query ? { OR: [
          { displayName: { contains: query, mode: "insensitive" as const } },
          { email: { contains: query, mode: "insensitive" as const } },
        ] } : {}),
      },
    };
    const [sessions, total, events] = await Promise.all([
      prisma.authSession.findMany({
        where,
        orderBy: [{ lastSeenAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 50,
        take: 50,
        select: {
          id: true, createdAt: true, expiresAt: true, lastSeenAt: true, userAgent: true,
          user: { select: { id: true, displayName: true, email: true } },
        },
      }),
      prisma.authSession.count({ where }),
      prisma.platformSecurityEvent.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
        select: {
          id: true, action: true, sessionId: true, createdAt: true, metadata: true,
          actor: { select: { displayName: true, email: true } },
          targetUser: { select: { displayName: true, email: true } },
        },
      }),
    ]);
    return NextResponse.json({
      sessions: sessions.map(session => ({
        id: session.id,
        createdAt: session.createdAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
        lastSeenAt: session.lastSeenAt?.toISOString() ?? null,
        userAgent: session.userAgent,
        user: session.user,
        isCurrent: session.id === current?.id,
      })),
      events: events.map(event => ({
        id: event.id, action: event.action, sessionId: event.sessionId,
        createdAt: event.createdAt.toISOString(), metadata: event.metadata,
        actor: event.actor, targetUser: event.targetUser,
      })),
      page, pageSize: 50, total, hasMore: page * 50 < total,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PlatformAdminError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load platform security sessions." }, { status: 500 });
  }
}
