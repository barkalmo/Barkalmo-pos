import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { encryptMpesaSecret, serializeMpesaConfiguration } from "@/lib/payments/mpesa-daraja";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "organization.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const configuration = await prisma.mpesaConfiguration.findUnique({ where: { organizationId: actor.organizationId } });
    return NextResponse.json({ configuration: configuration ? serializeMpesaConfiguration(configuration) : null });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load M-Pesa configuration." }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  const businessShortCode = typeof payload.businessShortCode === "string" ? payload.businessShortCode.trim() : "";
  const transactionType = payload.transactionType;
  const environment = payload.environment;
  const consumerKey = typeof payload.consumerKey === "string" ? payload.consumerKey.trim() : "";
  const consumerSecret = typeof payload.consumerSecret === "string" ? payload.consumerSecret.trim() : "";
  const passkey = typeof payload.passkey === "string" ? payload.passkey.trim() : "";
  if (!/^\d{5,7}$/.test(businessShortCode) ||
      !["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(String(transactionType)) ||
      !["SANDBOX", "PRODUCTION"].includes(String(environment)) ||
      !consumerKey || consumerKey.length > 300 || !consumerSecret || consumerSecret.length > 300 ||
      !passkey || passkey.length > 500) {
    return NextResponse.json({ error: "Enter a valid shortcode, transaction type, environment and all three Daraja credentials." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "organization.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const platformProvider = await prisma.platformPaymentProvider.findUnique({ where: { provider: "MPESA" } });
    if (platformProvider?.enabled === false) return NextResponse.json({ error: "M-Pesa is temporarily unavailable at platform level." }, { status: 409 });
    const encrypted = {
      consumerKeyCiphertext: encryptMpesaSecret(consumerKey),
      consumerSecretCiphertext: encryptMpesaSecret(consumerSecret),
      passkeyCiphertext: encryptMpesaSecret(passkey),
    };
    const saved = await prisma.mpesaConfiguration.upsert({
      where: { organizationId: actor.organizationId },
      create: {
        organizationId: actor.organizationId, businessShortCode, transactionType: String(transactionType),
        environment: String(environment), ...encrypted, enabled: true, updatedById: actor.userId,
      },
      update: {
        businessShortCode, transactionType: String(transactionType), environment: String(environment),
        ...encrypted, enabled: true, updatedById: actor.userId,
      },
    });
    await prisma.auditEvent.create({ data: {
      organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
      action: "payments.mpesa.configuration_updated", entityType: "MpesaConfiguration", entityId: saved.id,
      metadata: { businessShortCode, transactionType: String(transactionType), environment: String(environment), credentialsEncrypted: true },
    } });
    return NextResponse.json({ configuration: serializeMpesaConfiguration(saved) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MPESA_CONFIG_ENCRYPTION_KEY")) {
      return NextResponse.json({ error: "M-Pesa configuration encryption is not enabled on this deployment. An administrator must configure the server-side encryption key first." }, { status: 503 });
    }
    return NextResponse.json({ error: "Unable to save encrypted M-Pesa configuration." }, { status: 500 });
  }
}
