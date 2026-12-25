import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth/password";
import { createUserSession, SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from "@/lib/auth/session";
import { PERMISSION_CATALOG } from "@/lib/domain/permission-catalog";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const OWNER_EXTRA_PERMISSIONS = [
  ["employees.invite", "Invite employees to the organisation."],
  ["employees.roles.assign", "Assign and remove organisation employee roles."],
  ["promotions.read", "View organisation promotions and offers."],
  ["online_orders.read", "View customer online orders for an organisation branch."],
  ["online_orders.manage", "Update customer online order fulfilment status."],
] as const;

function slugify(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

function allowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  try {
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const host = forwardedHost || request.headers.get("host");
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = forwardedProto || request.nextUrl.protocol.replace(/:$/, "");

    if (!host || !protocol || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return false;
    if (protocol !== "https" && protocol !== "http") return false;

    return new URL(origin).origin === new URL(`${protocol}://${host}`).origin;
  } catch {
    return false;
  }
}

async function enforceSignupRateLimit(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = request.headers.get("x-real-ip")?.trim() || forwarded || "unknown";
  const key = createHash("sha256").update(`signup:${ip}`).digest("hex");
  const now = new Date();
  const existing = await prisma.authAttempt.findUnique({ where: { emailHash: key } });
  if (existing?.blockedUntil && existing.blockedUntil > now) return false;
  if (existing && existing.windowStartedAt.getTime() < now.getTime() - 15 * 60 * 1000) {
    await prisma.authAttempt.update({
      where: { emailHash: key },
      data: { failures: 1, windowStartedAt: now, blockedUntil: null },
    });
    return true;
  }
  const attempt = await prisma.authAttempt.upsert({
    where: { emailHash: key },
    create: { emailHash: key, failures: 1, windowStartedAt: now },
    update: { failures: { increment: 1 } },
    select: { failures: true },
  });
  if (attempt.failures >= 5) {
    await prisma.authAttempt.update({
      where: { emailHash: key },
      data: { blockedUntil: new Date(now.getTime() + 15 * 60 * 1000) },
    });
    return false;
  }
  return true;
}

export async function POST(request: NextRequest) {
  if (!allowedOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Please submit valid registration details." }, { status: 400 }); }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Registration details are required." }, { status: 400 });
  }

  const data = body as Record<string, unknown>;
  const displayName = typeof data.displayName === "string" ? data.displayName.trim() : "";
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  const password = typeof data.password === "string" ? data.password : "";
  const organizationName = typeof data.organizationName === "string" ? data.organizationName.trim() : "";
  const branchName = typeof data.branchName === "string" ? data.branchName.trim() : "Main branch";
  const slug = slugify(typeof data.slug === "string" && data.slug.trim() ? data.slug : organizationName);

  if (displayName.length < 2 || displayName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      password.length < 12 || password.length > 256 ||
      organizationName.length < 2 || organizationName.length > 120 ||
      branchName.length < 2 || branchName.length > 100 ||
      slug.length < 3 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return NextResponse.json({
      error: "Check the required fields. Use a valid email, a password of at least 12 characters, and a workspace address with at least 3 characters.",
    }, { status: 400 });
  }

  try {
    if (!(await enforceSignupRateLimit(request))) {
      return NextResponse.json(
        { error: "Too many registration attempts from this network. Please wait 15 minutes and try again." },
        { status: 429, headers: { "Retry-After": "900" } },
      );
    }

    const passwordHash = await hashPassword(password);
    const created = await prisma.$transaction(async (tx) => {
      const existingUser = await tx.user.findUnique({ where: { email }, select: { id: true } });
      if (existingUser) throw new Error("EMAIL_ALREADY_REGISTERED");
      const existingOrganization = await tx.organization.findUnique({ where: { slug }, select: { id: true } });
      if (existingOrganization) throw new Error("WORKSPACE_ADDRESS_TAKEN");

      const user = await tx.user.create({
        data: { email, displayName, passwordHash, status: "ACTIVE" },
        select: { id: true, email: true, displayName: true },
      });
      const organization = await tx.organization.create({
        data: { name: organizationName, slug, status: "ACTIVE" },
        select: { id: true, name: true, slug: true },
      });
      const branch = await tx.branch.create({
        data: { organizationId: organization.id, name: branchName, code: "MAIN", status: "ACTIVE" },
        select: { id: true, name: true },
      });

      const permissions = await Promise.all([...PERMISSION_CATALOG, ...OWNER_EXTRA_PERMISSIONS].map(([code, description]) =>
        tx.permission.upsert({
          where: { code },
          create: { code, description },
          update: { description },
          select: { id: true },
        }),
      ));
      const ownerRole = await tx.role.create({
        data: {
          organizationId: organization.id,
          name: "Organisation owner",
          key: "owner",
          description: "Full access to this organisation and its branches.",
          isDefault: true,
          permissions: { create: permissions.map((permission) => ({ permissionId: permission.id })) },
        },
        select: { id: true },
      });
      const membership = await tx.membership.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          status: "ACTIVE",
          branches: { create: { branchId: branch.id } },
          roles: { create: { roleId: ownerRole.id } },
        },
        select: { id: true },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: organization.id,
          branchId: branch.id,
          actorUserId: user.id,
          action: "organization.self_registered",
          entityType: "Organization",
          entityId: organization.id,
          metadata: { membershipId: membership.id, registrationMode: "self_service_test" },
        },
      });
      return { user, organization, branch };
    }, { isolationLevel: "Serializable" });

    const session = await createUserSession(created.user.id, request.headers.get("user-agent"));
    const response = NextResponse.json({
      registered: true,
      authenticated: true,
      user: created.user,
      organization: created.organization,
      branch: created.branch,
      redirectTo: `/organizations/${created.organization.slug}/branches/${created.branch.id}/checkout`,
      emailVerificationRequired: false,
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
    if (error instanceof Error && error.message === "EMAIL_ALREADY_REGISTERED") {
      return NextResponse.json({ error: "An account with this email already exists. Sign in instead." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "WORKSPACE_ADDRESS_TAKEN") {
      return NextResponse.json({ error: "That workspace address is already in use. Choose another one." }, { status: 409 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "This email or workspace address is already registered." }, { status: 409 });
    }
    return NextResponse.json({ error: "Registration is temporarily unavailable. Please try again." }, { status: 503 });
  }
}
