import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { decryptMpesaSecret } from "@/lib/payments/mpesa-daraja";
import { verifyPaystackTransaction } from "@/lib/payments/paystack";
import { finalizePosSalePayment } from "@/lib/payments/paystack-pos-finalizer";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function responseError(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to reconcile the paid POS sale." }, { status: 500 });
}

function metadataObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try { return JSON.parse(value) as Record<string, unknown>; } catch { return null; }
  }
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

function paymentMethod(channel: string | undefined) {
  if (channel === "card") return "CARD" as const;
  if (channel === "mobile_money") return "MOBILE_MONEY" as const;
  return "BANK_TRANSFER" as const;
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.read")) return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    const payments = await prisma.paystackPayment.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, saleId: { not: null }, status: "DUPLICATE" },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: {
        reference: true, amount: true, currencyCode: true, resultDescription: true, updatedAt: true,
        sale: { select: { id: true, receiptNo: true, status: true, grandTotal: true, createdAt: true } },
      },
    });
    return NextResponse.json({ payments: payments.filter(item => item.sale).map(item => ({
      reference: item.reference, amount: item.amount.toString(), currencyCode: item.currencyCode,
      resultDescription: item.resultDescription, updatedAt: item.updatedAt.toISOString(),
      sale: { ...item.sale!, grandTotal: item.sale!.grandTotal.toString(), createdAt: item.sale!.createdAt.toISOString() },
    })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return responseError(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  const { slug, branchId } = await params;
  let input: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object") return NextResponse.json({ error: "A payment reference is required." }, { status: 400 });
    input = body as Record<string, unknown>;
  } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (!/^[A-Za-z0-9-]{12,120}$/.test(reference)) return NextResponse.json({ error: "A valid payment reference is required." }, { status: 400 });

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.create") || !hasPermission(actor.permissions, "inventory.movement.create")) {
      return NextResponse.json({ error: "Sales creation and inventory movement permissions are required for reconciliation." }, { status: 403 });
    }
    const payment = await prisma.paystackPayment.findFirst({
      where: { reference, organizationId: actor.organizationId, branchId: actor.branchId, status: "DUPLICATE", saleId: { not: null } },
    });
    if (!payment?.saleId) return NextResponse.json({ error: "No paid POS sale is awaiting reconciliation for this reference." }, { status: 404 });
    const configuration = await prisma.paystackConfiguration.findUnique({ where: { organizationId: actor.organizationId } });
    if (!configuration) return NextResponse.json({ error: "Paystack configuration is unavailable." }, { status: 409 });
    const secretKey = decryptMpesaSecret(configuration.secretKeyCiphertext);
    const verified = await verifyPaystackTransaction(secretKey, reference);
    if (
      verified.status !== "success" ||
      verified.reference !== reference ||
      verified.currency !== payment.currencyCode ||
      !Number.isSafeInteger(verified.amount) ||
      verified.amount !== payment.amount.mul(100).toNumber()
    ) return NextResponse.json({ error: "The provider has not confirmed an exact successful payment for this sale." }, { status: 409 });
    const metadata = metadataObject(verified.metadata);
    if (metadata?.paymentType !== "POS_SALE" || metadata?.organizationId !== payment.organizationId || metadata?.branchId !== payment.branchId || metadata?.saleId !== payment.saleId) {
      return NextResponse.json({ error: "Verified payment metadata does not match this organisation, branch and sale." }, { status: 409 });
    }
    try {
      await finalizePosSalePayment(payment as typeof payment & { saleId: string }, paymentMethod(typeof metadata.channel === "string" ? metadata.channel : undefined), true);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Stock reconciliation is still required.";
      return NextResponse.json({ error: reason.slice(0, 400), status: "RECONCILIATION_REQUIRED" }, { status: 409 });
    }
    await prisma.auditEvent.create({
      data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "sale.paystack_payment_reconciled", entityType: "Sale", entityId: payment.saleId,
        metadata: { reference, amount: payment.amount.toString(), currencyCode: payment.currencyCode },
      },
    });
    return NextResponse.json({ status: "SUCCESS", reference, saleId: payment.saleId });
  } catch (error) { return responseError(error); }
}
