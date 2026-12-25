import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requirePlatformAdmin();
    const query = (request.nextUrl.searchParams.get("q") || "").trim().slice(0, 100);
    const pageValue = Number(request.nextUrl.searchParams.get("page") || "1");
    const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? Math.min(pageValue, 100000) : 1;
    const pageSize = 20;
    const where = query
      ? { OR: [{ name: { contains: query, mode: "insensitive" as const } }, { slug: { contains: query, mode: "insensitive" as const } }] }
      : {};

    const [total, organizations] = await Promise.all([
      prisma.organization.count({ where }),
      prisma.organization.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          createdAt: true,
          _count: {
            select: {
              branches: true,
              memberships: true,
              products: true,
            },
          },
        },
      }),
    ]);

    return NextResponse.json({
      organizations: organizations.map((organization) => ({
        ...organization,
        createdAt: organization.createdAt.toISOString(),
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PlatformAdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load platform organisations." }, { status: 500 });
  }
}
