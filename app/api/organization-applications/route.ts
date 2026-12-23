import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function slugify(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Please submit a valid application form." }, { status: 400 }); }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Application details are required." }, { status: 400 });
  }
  const data = body as Record<string, unknown>;
  const organizationName = typeof data.organizationName === "string" ? data.organizationName.trim() : "";
  const businessType = typeof data.businessType === "string" ? data.businessType.trim() : "";
  const contactName = typeof data.contactName === "string" ? data.contactName.trim() : "";
  const contactEmail = typeof data.contactEmail === "string" ? data.contactEmail.trim().toLowerCase() : "";
  const contactPhone = typeof data.contactPhone === "string" ? data.contactPhone.trim() : "";
  const country = typeof data.country === "string" ? data.country.trim() : "";
  const firstBranchName = typeof data.firstBranchName === "string" ? data.firstBranchName.trim() : "";
  const notes = typeof data.notes === "string" ? data.notes.trim() : "";
  const requestedSlug = slugify(typeof data.requestedSlug === "string" && data.requestedSlug.trim() ? data.requestedSlug : organizationName);

  if (organizationName.length < 2 || organizationName.length > 120 ||
      businessType.length < 2 || businessType.length > 80 ||
      contactName.length < 2 || contactName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) || contactEmail.length > 254 ||
      country.length < 2 || country.length > 80 ||
      firstBranchName.length < 2 || firstBranchName.length > 100 ||
      requestedSlug.length < 3 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(requestedSlug) ||
      contactPhone.length > 40 || notes.length > 1200) {
    return NextResponse.json({ error: "Please check the required fields and try again." }, { status: 400 });
  }

  try {
    const recentDuplicate = await prisma.organizationApplication.findFirst({
      where: {
        contactEmail,
        status: "PENDING",
        createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (recentDuplicate) {
      return NextResponse.json({ error: "An application from this email is already awaiting review." }, { status: 409 });
    }
    const application = await prisma.organizationApplication.create({
      data: {
        organizationName, requestedSlug, businessType, contactName, contactEmail,
        contactPhone: contactPhone || null, country, firstBranchName, notes: notes || null,
      },
      select: { id: true, createdAt: true },
    });
    return NextResponse.json({
      submitted: true,
      applicationReference: application.id,
      submittedAt: application.createdAt.toISOString(),
      message: "Your request has been received. The Barkalmo team will review it before creating your organisation workspace.",
    }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "We could not receive the application right now. Please try again later." }, { status: 503 });
  }
}
