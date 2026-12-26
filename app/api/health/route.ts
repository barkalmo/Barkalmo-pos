import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const timestamp = new Date().toISOString();
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: "ok",
      service: "barkalmo-cloud-pos",
      checks: { database: "ok" },
      databaseLatencyMs: Date.now() - startedAt,
      timestamp,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({
      status: "degraded",
      service: "barkalmo-cloud-pos",
      checks: { database: "unavailable" },
      timestamp,
    }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
