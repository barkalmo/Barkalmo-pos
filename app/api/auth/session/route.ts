import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/auth/password";
import {
  clearFailedLogins,
  isLoginBlocked,
  loginAttemptKey,
  recordFailedLogin,
} from "@/lib/auth/login-throttle";
import {
  createUserSession,
  getCurrentSession,
  revokeCurrentSession,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from "@/lib/auth/session";

export const runtime = "nodejs";

const INVALID_CREDENTIALS = {
  error: "Invalid email or password",
};

function originIsAllowed(request: NextRequest): boolean {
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

export async function GET() {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 200 });
  }

  return NextResponse.json({
    authenticated: true,
    user: {
      id: session.user.id,
      email: session.user.email,
      displayName: session.user.displayName,
    },
    expiresAt: session.expiresAt.toISOString(),
  });
}

export async function POST(request: NextRequest) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  if (
    typeof payload.email !== "string" ||
    typeof payload.password !== "string" ||
    payload.email.length > 254 ||
    payload.password.length < 1 ||
    payload.password.length > 256
  ) {
    return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
  }

  const email = payload.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json(INVALID_CREDENTIALS, { status: 401 });
  }

  const attemptKey = loginAttemptKey(email);

  try {
    if (await isLoginBlocked(attemptKey)) {
      return NextResponse.json(
        { error: "Too many unsuccessful attempts. Try again later." },
        { status: 429, headers: { "Retry-After": "900" } },
      );
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        displayName: true,
        passwordHash: true,
        status: true,
      },
    });

    const passwordValid = await verifyPassword(payload.password, user?.passwordHash);
    if (!user || user.status !== "ACTIVE" || !passwordValid) {
      await recordFailedLogin(attemptKey);
      return NextResponse.json(INVALID_CREDENTIALS, { status: 401 });
    }

    await clearFailedLogins(attemptKey);
    const session = await createUserSession(
      user.id,
      request.headers.get("user-agent"),
    );

    const response = NextResponse.json({
      authenticated: true,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
      },
      expiresAt: session.expiresAt.toISOString(),
    });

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
  } catch {
    return NextResponse.json(
      { error: "Authentication service is temporarily unavailable" },
      { status: 503 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }

  try {
    await revokeCurrentSession();
    const response = NextResponse.json({ authenticated: false });
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: "",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
      maxAge: 0,
    });
    return response;
  } catch {
    return NextResponse.json(
      { error: "Unable to end the session right now" },
      { status: 503 },
    );
  }
}
