import { NextRequest, NextResponse } from "next/server";
import { OrganizationApplicationStatus } from "@/generated/prisma/client";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requirePlatformAdmin();
    const status = request.nextUrl.searchParams.get("status");
    const where = status === "PENDING" || status === "APPROVED" || status === "REJECTED"
      ? { status: status as OrganizationApplicationStatus }
      : {};
    const applications = await prisma.organizationApplication.findMany({
      where,
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
      select: {
        id: true, organizationName: true, requestedSlug: true, businessType: true,
        contactName: true, contactEmail: true, contactPhone: true, country: true,
        firstBranchName: true, notes: true, status: true, reviewNote: true,
        reviewedAt: true, createdAt: true, organizationId: true,
        reviewedBy: { select: { displayName: true, email: true } },
      },
    });
    return NextResponse.json({ applications });
  } catch (error) {
    if (error instanceof PlatformAdminError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load organisation applications." }, { status: 500 });
  }
}
