import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/auth/password";
import { createUserSession, SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from "@/lib/auth/session";

export const runtime = "nodejs";

function originIsAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; }
  catch { return false; }
}

export async function POST(request: NextRequest) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invitation details are required" }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;
  const token = typeof payload.token === "string" ? payload.token : "";
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const password = typeof payload.password === "string" ? payload.password : "";

  if (token.length < 32 || token.length > 128 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: "Invitation is invalid or expired" }, { status: 400 });
  }
  if (password.length < 12 || password.length > 256) {
    return NextResponse.json({ error: "Password must be between 12 and 256 characters" }, { status: 400 });
  }

  try {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = new Date();
    const validInvitation = await prisma.employeeInvitation.findFirst({
      where: {
        tokenHash,
        email,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
        organization: { status: "ACTIVE" },
        branch: { status: "ACTIVE" },
      },
      select: { id: true },
    });
    if (!validInvitation) {
      return NextResponse.json({ error: "Invitation is invalid, expired, or already used" }, { status: 400 });
    }
    const passwordHash = await hashPassword(password);

    const created = await prisma.$transaction(async (tx) => {
      const invitation = await tx.employeeInvitation.findFirst({
        where: {
          tokenHash,
          email,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
          organization: { status: "ACTIVE" },
          branch: { status: "ACTIVE" },
        },
        include: { roles: { select: { roleId: true, role: { select: { organizationId: true } } } } },
      });
      if (!invitation || invitation.roles.length === 0 ||
          invitation.roles.some((assignment) => assignment.role.organizationId !== invitation.organizationId)) {
        throw new Error("INVITATION_INVALID");
      }

      const existingUser = await tx.user.findUnique({ where: { email }, select: { id: true } });
      if (existingUser) throw new Error("ACCOUNT_EXISTS");

      const user = await tx.user.create({
        data: {
          email,
          displayName: invitation.displayName,
          passwordHash,
          status: "ACTIVE",
        },
        select: { id: true, email: true, displayName: true },
      });

      const membership = await tx.membership.create({
        data: {
          organizationId: invitation.organizationId,
          userId: user.id,
          status: "ACTIVE",
          branches: { create: { branchId: invitation.branchId } },
          roles: { create: invitation.roles.map((assignment) => ({ roleId: assignment.roleId })) },
        },
        select: { id: true },
      });

      const claimed = await tx.employeeInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (claimed.count !== 1) throw new Error("INVITATION_INVALID");

      await tx.auditEvent.create({
        data: {
          organizationId: invitation.organizationId,
          branchId: invitation.branchId,
          actorUserId: user.id,
          action: "employee.invitation.accepted",
          entityType: "Membership",
          entityId: membership.id,
          metadata: { invitationId: invitation.id },
        },
      });

      return user;
    }, { isolationLevel: "Serializable" });

    const session = await createUserSession(created.id, request.headers.get("user-agent"));
    const response = NextResponse.json({
      authenticated: true,
      user: created,
      expiresAt: session.expiresAt.toISOString(),
    }, { status: 201 });
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: session.token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: session.expiresAt,
      maxAge: SESSION_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    if (error instanceof Error && error.message === "ACCOUNT_EXISTS") {
      return NextResponse.json({ error: "An account already exists for this email. Sign in and ask an organization administrator to add your membership." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "INVITATION_INVALID") {
      return NextResponse.json({ error: "Invitation is invalid, expired, or already used" }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to accept invitation right now" }, { status: 503 });
  }
}
