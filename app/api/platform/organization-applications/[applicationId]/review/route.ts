import { randomBytes, createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin, PlatformAdminError } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const OWNER_PERMISSIONS = [
  ["employees.read", "View employees assigned to the organisation branch."],
  ["employees.invite", "Invite employees to the organisation."],
  ["employees.roles.assign", "Assign and remove organisation employee roles."],
  ["products.read", "View the organisation product catalogue."],
  ["products.manage", "Create and update products and product codes."],
  ["inventory.movement.create", "Record permitted inventory movements."],
  ["customers.read", "View organization customer records."],
  ["customers.manage", "Manage customer profiles and loyalty settings."],
  ["promotions.read", "View organization promotions and offers."],
  ["promotions.manage", "Create, edit and activate organization promotions."],
  ["online_orders.read", "View customer online orders for an organization branch."],
  ["online_orders.manage", "Update customer online order fulfilment status."],
  ["purchasing.read", "View suppliers and purchase orders."],
  ["purchasing.manage", "Manage suppliers, purchase orders and goods receiving."],
] as const;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ applicationId: string }> },
) {
  let actor: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try { actor = await requirePlatformAdmin(); }
  catch (error) {
    if (error instanceof PlatformAdminError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to verify platform access." }, { status: 500 });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== request.nextUrl.origin) {
        return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
    }
  }
  const { applicationId } = await params;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "A valid review decision is required." }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "A review decision is required." }, { status: 400 });
  const payload = body as Record<string, unknown>;
  const decision = payload.decision;
  const reviewNote = typeof payload.reviewNote === "string" ? payload.reviewNote.trim() : "";
  if ((decision !== "APPROVE" && decision !== "REJECT") || reviewNote.length > 1000) {
    return NextResponse.json({ error: "Choose approve or reject and keep the review note under 1,000 characters." }, { status: 400 });
  }

  try {
    const current = await prisma.organizationApplication.findUnique({
      where: { id: applicationId },
      select: { id: true, status: true, requestedSlug: true },
    });
    if (!current || current.status !== "PENDING") {
      return NextResponse.json({ error: "This application is no longer awaiting review." }, { status: 409 });
    }
    if (decision === "REJECT") {
      const updated = await prisma.organizationApplication.updateMany({
        where: { id: applicationId, status: "PENDING" },
        data: { status: "REJECTED", reviewedById: actor.userId, reviewedAt: new Date(), reviewNote: reviewNote || null },
      });
      if (updated.count !== 1) return NextResponse.json({ error: "Application status changed. Refresh the list." }, { status: 409 });
      return NextResponse.json({ reviewed: true, status: "REJECTED" });
    }

    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const result = await prisma.$transaction(async (tx) => {
      const application = await tx.organizationApplication.findUnique({ where: { id: applicationId } });
      if (!application || application.status !== "PENDING") throw new Error("APPLICATION_ALREADY_REVIEWED");
      const slugTaken = await tx.organization.findUnique({ where: { slug: application.requestedSlug }, select: { id: true } });
      if (slugTaken) throw new Error("ORGANIZATION_SLUG_TAKEN");

      const organization = await tx.organization.create({
        data: { name: application.organizationName, slug: application.requestedSlug, status: "ACTIVE" },
        select: { id: true, name: true, slug: true },
      });
      const branch = await tx.branch.create({
        data: { organizationId: organization.id, name: application.firstBranchName, code: "MAIN", status: "ACTIVE" },
        select: { id: true, name: true },
      });
      const permissions = await Promise.all(OWNER_PERMISSIONS.map(([code, description]) =>
        tx.permission.upsert({ where: { code }, create: { code, description }, update: { description }, select: { id: true } }),
      ));
      const ownerRole = await tx.role.create({
        data: {
          organizationId: organization.id,
          name: "Organisation owner",
          key: "owner",
          description: "Initial organisation owner role provisioned by Barkalmo.",
          isDefault: true,
          permissions: { create: permissions.map((permission) => ({ permissionId: permission.id })) },
        },
        select: { id: true },
      });

      const existingUser = await tx.user.findUnique({ where: { email: application.contactEmail }, select: { id: true, status: true } });
      if (existingUser && existingUser.status !== "ACTIVE") throw new Error("OWNER_ACCOUNT_INACTIVE");
      let ownerAccess: "existing_account_linked" | "invitation_created";
      let invitationUrl: string | null = null;
      if (existingUser) {
        const membership = await tx.membership.create({
          data: {
            organizationId: organization.id,
            userId: existingUser.id,
            status: "ACTIVE",
            branches: { create: { branchId: branch.id } },
            roles: { create: { roleId: ownerRole.id } },
          },
          select: { id: true },
        });
        ownerAccess = "existing_account_linked";
        await tx.auditEvent.create({
          data: {
            organizationId: organization.id, branchId: branch.id, actorUserId: actor.userId,
            action: "organization.owner.linked", entityType: "Membership", entityId: membership.id,
            metadata: { applicationId: application.id, ownerUserId: existingUser.id },
          },
        });
      } else {
        const invitation = await tx.employeeInvitation.create({
          data: {
            organizationId: organization.id, branchId: branch.id, invitedById: actor.userId,
            email: application.contactEmail, displayName: application.contactName,
            tokenHash, expiresAt,
          },
          select: { id: true },
        });
        await tx.employeeInvitationRole.create({
          data: { invitationId: invitation.id, roleId: ownerRole.id },
        });
        ownerAccess = "invitation_created";
        invitationUrl = invitation.id;
      }

      const updated = await tx.organizationApplication.updateMany({
        where: { id: application.id, status: "PENDING" },
        data: {
          status: "APPROVED", reviewedById: actor.userId, reviewedAt: new Date(),
          reviewNote: reviewNote || null, organizationId: organization.id,
        },
      });
      if (updated.count !== 1) throw new Error("APPLICATION_ALREADY_REVIEWED");
      await tx.auditEvent.create({
        data: {
          organizationId: organization.id, branchId: branch.id, actorUserId: actor.userId,
          action: "organization.provisioned", entityType: "Organization", entityId: organization.id,
          metadata: { applicationId: application.id, slug: organization.slug, ownerAccess },
        },
      });
      return { organization, branch, ownerAccess, invitationUrl };
    }, { isolationLevel: "Serializable" });

    const inviteUrl = result.invitationUrl
      ? new URL(`/accept-invitation?token=${encodeURIComponent(token)}`, request.nextUrl.origin).toString()
      : null;
    return NextResponse.json({
      reviewed: true, status: "APPROVED",
      organization: result.organization, branch: result.branch,
      ownerAccess: result.ownerAccess, invitationUrl: inviteUrl,
      invitationExpiresAt: inviteUrl ? expiresAt.toISOString() : null,
    }, { status: 200 });
  } catch (error) {
    if (error instanceof Error && error.message === "ORGANIZATION_SLUG_TAKEN") {
      return NextResponse.json({ error: "That organisation workspace address is already in use. Ask the applicant to submit a different preferred address." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "OWNER_ACCOUNT_INACTIVE") {
      return NextResponse.json({ error: "The applicant email belongs to an inactive account. Resolve that account before approving this organisation." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "APPLICATION_ALREADY_REVIEWED") {
      return NextResponse.json({ error: "This application has already been reviewed." }, { status: 409 });
    }
    return NextResponse.json({ error: "Unable to provision the organisation. No partial workspace was committed." }, { status: 503 });
  }
}
