import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference") || "";
  const requestedReturn = request.nextUrl.searchParams.get("returnTo") || "/";
  const safeReturn = requestedReturn.startsWith("/") && !requestedReturn.startsWith("//") && !requestedReturn.includes("\\\\") ? requestedReturn : "/";
  const destination = new URL(safeReturn, request.nextUrl.origin);
  destination.searchParams.set("payment", reference ? "processing" : "not-confirmed");
  if (reference) destination.searchParams.set("reference", reference.slice(0, 120));
  return NextResponse.redirect(destination, { status: 303 });
}
