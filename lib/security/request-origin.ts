import type { NextRequest } from "next/server";

/**
 * Validate browser mutation origins behind trusted reverse proxies.
 * Render terminates TLS before forwarding requests, so nextUrl.origin may
 * describe the internal hop rather than the public HTTPS origin.
 */
export function isSameRequestOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  let parsedOrigin: string;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    parsedOrigin = parsed.origin;
  } catch {
    return false;
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host");
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || request.nextUrl.protocol.replace(/:$/, "");

  const allowedOrigins = new Set<string>([request.nextUrl.origin]);
  if (host && (proto === "http" || proto === "https")) {
    allowedOrigins.add(`${proto}://${host}`);
  }
  return allowedOrigins.has(parsedOrigin);
}
