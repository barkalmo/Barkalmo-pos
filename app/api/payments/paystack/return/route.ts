import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference") || "";
  const destination = new URL("/", request.url);
  destination.searchParams.set("payment", reference ? "processing" : "not-confirmed");
  if (reference) destination.searchParams.set("reference", reference.slice(0, 120));
  return NextResponse.redirect(destination, { status: 303 });
}
