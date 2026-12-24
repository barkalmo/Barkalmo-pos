import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const organization = await prisma.organization.findFirst({
    where: { slug, status: "ACTIVE" },
    select: {
      id: true, name: true, slug: true,
      branches: { where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } },
      products: {
        where: { status: "ACTIVE" },
        orderBy: [{ name: "asc" }, { sku: "asc" }],
        select: { id: true, name: true, sku: true, description: true, unitPrice: true, unitOfMeasure: true, quantityScale: true },
      },
    },
  });
  if (!organization || organization.branches.length === 0) {
    return NextResponse.json({ error: "This store is not currently available." }, { status: 404 });
  }
  return NextResponse.json({
    store: { name: organization.name, slug: organization.slug },
    branches: organization.branches,
    products: organization.products.map(product => ({ ...product, unitPrice: product.unitPrice.toString() })),
  }, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } });
}
