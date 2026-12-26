import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { decryptMpesaSecret, encryptMpesaSecret, serializeMpesaConfiguration } from "@/lib/payments/mpesa-daraja";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

async function actorFor(slug: string) {
  const session = await getCurrentSession();
  if (!session) {
    return { response: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  }

  const organization = await prisma.organization.findFirst({
    where: { slug, status: "ACTIVE" },
    select: { id: true },
  });
  if (!organization) {
    return { response: NextResponse.json({ error: "Organisation not found." }, { status: 404 }) };
  }

  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const membership = platformAdmin
    ? null
    : await prisma.membership.findFirst({
        where: {
          organizationId: organization.id,
          userId: session.user.id,
          status: "ACTIVE",
          startsAt: { lte: now },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        include: {
          roles: {
            include: {
              role: {
                include: {
                  permissions: {
                    include: {
                      permission: { select: { code: true } },
                    },
                  },
                },
              },
            },
          },
        },
      });

  if (
    (!membership && !platformAdmin) ||
    membership?.roles.some(({ role }) => role.organizationId !== organization.id)
  ) {
    return { response: NextResponse.json({ error: "Active organisation membership required." }, { status: 403 }) };
  }

  const permissions = platformAdmin
    ? ["*"]
    : membership!.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.code));
  if (!hasPermission(permissions, "organization.manage")) {
    return { response: NextResponse.json({ error: "Organisation management permission required." }, { status: 403 }) };
  }

  return { session, organization };
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const actor = await actorFor(slug);
    if ("response" in actor) return actor.response;

    const [mpesa, paystack, platformProviders] = await Promise.all([
      prisma.mpesaConfiguration.findUnique({ where: { organizationId: actor.organization.id } }),
      prisma.paystackConfiguration.findUnique({ where: { organizationId: actor.organization.id } }),
      prisma.platformPaymentProvider.findMany(),
    ]);
    const availability = Object.fromEntries(platformProviders.map(item => [item.provider, item.enabled]));

    return NextResponse.json(
      {
        platformAvailability: {
          mpesa: availability.MPESA !== false,
          paystack: availability.PAYSTACK !== false,
        },
        providers: {
          mpesa: mpesa
            ? { ...serializeMpesaConfiguration(mpesa), updatedAt: mpesa.updatedAt }
            : null,
          paystack: paystack
            ? {
                publicKey: paystack.publicKey,
                environment: paystack.environment,
                enabled: paystack.enabled,
                credentialsConfigured: true,
                updatedAt: paystack.updatedAt,
              }
            : null,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "Unable to load payment provider settings." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }

  const { slug } = await params;
  let input: Record<string, unknown>;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
  }

  const provider = input.provider;
  const enabled = input.enabled;
  if (!["MPESA", "PAYSTACK"].includes(String(provider)) || typeof enabled !== "boolean") {
    return NextResponse.json({ error: "Choose a supported provider and enabled state." }, { status: 400 });
  }

  try {
    const actor = await actorFor(slug);
    if ("response" in actor) return actor.response;

    if (provider === "MPESA") {
      const platformProvider = await prisma.platformPaymentProvider.findUnique({ where: { provider: "MPESA" } });
      if (enabled && platformProvider?.enabled === false) {
        return NextResponse.json({ error: "M-Pesa is currently unavailable at platform level. Contact the platform administrator." }, { status: 409 });
      }
      const current = await prisma.mpesaConfiguration.findUnique({
        where: { organizationId: actor.organization.id },
      });
      if (!current && !enabled) {
        return NextResponse.json({ error: "Configure M-Pesa before enabling it." }, { status: 409 });
      }

      const businessShortCode =
        typeof input.businessShortCode === "string"
          ? input.businessShortCode.trim()
          : current?.businessShortCode ?? "";
      const transactionType =
        typeof input.transactionType === "string"
          ? input.transactionType
          : current?.transactionType ?? "CustomerPayBillOnline";
      const environment =
        typeof input.environment === "string"
          ? input.environment
          : current?.environment ?? "SANDBOX";
      const consumerKey = typeof input.consumerKey === "string" ? input.consumerKey.trim() : "";
      const consumerSecret = typeof input.consumerSecret === "string" ? input.consumerSecret.trim() : "";
      const passkey = typeof input.passkey === "string" ? input.passkey.trim() : "";

      if (
        !/^\d{5,7}$/.test(businessShortCode) ||
        !["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(transactionType) ||
        !["SANDBOX", "PRODUCTION"].includes(environment) ||
        (!current && (!consumerKey || !consumerSecret || !passkey)) ||
        (consumerKey && consumerKey.length > 300) ||
        (consumerSecret && consumerSecret.length > 300) ||
        (passkey && passkey.length > 500)
      ) {
        return NextResponse.json(
          { error: "Enter valid Daraja details. Existing credentials can be retained by leaving secret fields blank." },
          { status: 400 },
        );
      }

      const saved = await prisma.mpesaConfiguration.upsert({
        where: { organizationId: actor.organization.id },
        create: {
          organizationId: actor.organization.id,
          businessShortCode,
          transactionType,
          environment,
          consumerKeyCiphertext: encryptMpesaSecret(consumerKey),
          consumerSecretCiphertext: encryptMpesaSecret(consumerSecret),
          passkeyCiphertext: encryptMpesaSecret(passkey),
          enabled,
          updatedById: actor.session.user.id,
        },
        update: {
          businessShortCode,
          transactionType,
          environment,
          ...(consumerKey ? { consumerKeyCiphertext: encryptMpesaSecret(consumerKey) } : {}),
          ...(consumerSecret ? { consumerSecretCiphertext: encryptMpesaSecret(consumerSecret) } : {}),
          ...(passkey ? { passkeyCiphertext: encryptMpesaSecret(passkey) } : {}),
          enabled,
          updatedById: actor.session.user.id,
        },
      });

      await prisma.auditEvent.create({
        data: {
          organizationId: actor.organization.id,
          actorUserId: actor.session.user.id,
          action: "payments.mpesa.configuration_updated",
          entityType: "MpesaConfiguration",
          entityId: saved.id,
          metadata: {
            businessShortCode,
            transactionType,
            environment,
            enabled,
            credentialsChanged: Boolean(consumerKey || consumerSecret || passkey),
          },
        },
      });

      return NextResponse.json({ provider: "MPESA", configuration: serializeMpesaConfiguration(saved) });
    }

    const platformProvider = await prisma.platformPaymentProvider.findUnique({ where: { provider: "PAYSTACK" } });
    if (enabled && platformProvider?.enabled === false) {
      return NextResponse.json({ error: "Paystack is currently unavailable at platform level. Contact the platform administrator." }, { status: 409 });
    }

    const current = await prisma.paystackConfiguration.findUnique({
      where: { organizationId: actor.organization.id },
    });
    if (!current && !enabled) {
      return NextResponse.json({ error: "Configure Paystack before enabling it." }, { status: 409 });
    }

    const publicKey =
      typeof input.publicKey === "string" ? input.publicKey.trim() : current?.publicKey ?? "";
    const secretKey = typeof input.secretKey === "string" ? input.secretKey.trim() : "";
    const webhookSecret = typeof input.webhookSecret === "string" ? input.webhookSecret.trim() : "";
    const environment =
      typeof input.environment === "string" ? input.environment : current?.environment ?? "TEST";
    const expectedPrefix = environment === "LIVE" ? "pk_live_" : "pk_test_";
    const secretPrefix = environment === "LIVE" ? "sk_live_" : "sk_test_";

    if (
      !["TEST", "LIVE"].includes(environment) ||
      !publicKey.startsWith(expectedPrefix) ||
      publicKey.length > 300 ||
      (!current && !secretKey) ||
      (current && current.environment !== environment && !secretKey) ||
      (secretKey && (!secretKey.startsWith(secretPrefix) || secretKey.length > 500)) ||
      (webhookSecret && (!webhookSecret.startsWith("whsec_") || webhookSecret.length > 500))
    ) {
      return NextResponse.json(
        { error: "Enter a matching Paystack public key, secret key and environment. Existing secret keys can be retained by leaving the secret field blank." },
        { status: 400 },
      );
    }

    const saved = await prisma.paystackConfiguration.upsert({
      where: { organizationId: actor.organization.id },
      create: {
        organizationId: actor.organization.id,
        publicKey,
        secretKeyCiphertext: encryptMpesaSecret(secretKey),
        ...(webhookSecret ? { webhookSecretCiphertext: encryptMpesaSecret(webhookSecret) } : {}),
        environment,
        enabled,
        updatedById: actor.session.user.id,
      },
      update: {
        publicKey,
        environment,
        enabled,
        updatedById: actor.session.user.id,
        ...(secretKey ? { secretKeyCiphertext: encryptMpesaSecret(secretKey) } : {}),
        ...(webhookSecret ? { webhookSecretCiphertext: encryptMpesaSecret(webhookSecret) } : {}),
      },
    });

    await prisma.auditEvent.create({
      data: {
        organizationId: actor.organization.id,
        actorUserId: actor.session.user.id,
        action: "payments.paystack.configuration_updated",
        entityType: "PaystackConfiguration",
        entityId: saved.id,
        metadata: { environment, enabled, credentialsChanged: Boolean(secretKey || webhookSecret) },
      },
    });

    return NextResponse.json({
      provider: "PAYSTACK",
      configuration: {
        publicKey: saved.publicKey,
        environment: saved.environment,
        enabled: saved.enabled,
        credentialsConfigured: true,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MPESA_CONFIG_ENCRYPTION_KEY")) {
      return NextResponse.json(
        { error: "Payment credential encryption is not enabled on this deployment. An administrator must configure the platform encryption key first." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Unable to save encrypted payment provider settings." }, { status: 500 });
  }
}


export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug } = await params;
  let input: Record<string, unknown>;
  try { input = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  if (input.provider !== "MPESA" && input.provider !== "PAYSTACK") return NextResponse.json({ error: "Choose M-Pesa or Paystack." }, { status: 400 });
  try {
    const actor = await actorFor(slug);
    if ("response" in actor) return actor.response;
    if (input.provider === "MPESA") {
      const config = await prisma.mpesaConfiguration.findUnique({ where: { organizationId: actor.organization.id } });
      if (!config) return NextResponse.json({ error: "Save M-Pesa settings before testing the connection." }, { status: 409 });
      const baseUrl = config.environment === "PRODUCTION" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
      const basic = Buffer.from(decryptMpesaSecret(config.consumerKeyCiphertext) + ":" + decryptMpesaSecret(config.consumerSecretCiphertext)).toString("base64");
      const response = await fetch(baseUrl + "/oauth/v1/generate?grant_type=client_credentials", {
        headers: { Authorization: "Basic " + basic, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => null) as { access_token?: string } | null;
      if (!response.ok || !data?.access_token) return NextResponse.json({ error: "Daraja could not authenticate these saved credentials. Check the shortcode, environment and merchant keys." }, { status: 502 });
      return NextResponse.json({ success: true, provider: "MPESA", environment: config.environment, message: "Daraja authentication succeeded. No payment was initiated." });
    }
    const config = await prisma.paystackConfiguration.findUnique({ where: { organizationId: actor.organization.id } });
    if (!config) return NextResponse.json({ error: "Save Paystack settings before testing the connection." }, { status: 409 });
    const secretKey = decryptMpesaSecret(config.secretKeyCiphertext);
    const response = await fetch("https://api.paystack.co/balance", {
      headers: { Authorization: "Bearer " + secretKey, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => null) as { status?: boolean; message?: string } | null;
    if (!response.ok || !data?.status) return NextResponse.json({ error: "Paystack could not authenticate these saved credentials. Check the key and environment." }, { status: 502 });
    return NextResponse.json({ success: true, provider: "PAYSTACK", environment: config.environment, message: "Paystack authentication succeeded. No payment was initiated." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MPESA_CONFIG_ENCRYPTION_KEY")) return NextResponse.json({ error: "Platform credential encryption is not active on this deployment yet. The saved encryption key will apply after the next deployment." }, { status: 503 });
    return NextResponse.json({ error: "Unable to test the saved payment provider connection." }, { status: 502 });
  }
}
