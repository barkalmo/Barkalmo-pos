import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness (/api/health) reports that the web process can answer requests.
 * Readiness also verifies that the database dependency is configured/reachable.
 */
export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      {
        status: "not_ready",
        service: "barkalmo-cloud-pos",
        checks: { database: "not_configured" },
      },
      { status: 503 },
    );
  }

  try {
    await prisma.$queryRawUnsafe("SELECT 1");
    return NextResponse.json({
      status: "ready",
      service: "barkalmo-cloud-pos",
      checks: { database: "ok" },
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      {
        status: "not_ready",
        service: "barkalmo-cloud-pos",
        checks: { database: "unavailable" },
      },
      { status: 503 },
    );
  }
}
