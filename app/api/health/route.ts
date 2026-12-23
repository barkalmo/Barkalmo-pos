import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "barkalmo-cloud-pos",
    timestamp: new Date().toISOString(),
  });
}