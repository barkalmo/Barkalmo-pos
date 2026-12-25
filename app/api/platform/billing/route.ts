import { NextRequest, NextResponse } from "next/server";
import { PaymentMethod, Prisma, SubscriptionBillingCycle, SubscriptionStatus } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { PlatformAdminError, requirePlatformAdmin } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const PAYMENT_METHODS = new Set<PaymentMethod>([PaymentMethod.CASH, PaymentMethod.CARD, PaymentMethod.MOBILE_MONEY, PaymentMethod.BANK_TRANSFER]);

function errorResponse(error: unknown) {
  if (error instanceof PlatformAdminError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "A plan code, invoice number or payment reference already exists." }, { status: 409 });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Billing data changed during this request. Refresh and retry." }, { status: 409 });
  return NextResponse.json({ error: "Unable to process platform billing." }, { status: 500 });
}
function money(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
  const result = new Prisma.Decimal(value);
  return result.isFinite() && !result.isNegative() ? result : null;
}
function date(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? null : parsed;
}
function addCycle(start: Date, cycle: SubscriptionBillingCycle) {
  const end = new Date(start);
  if (cycle === "ANNUAL") end.setUTCFullYear(end.getUTCFullYear() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}

export async function GET() {
  try {
    await requirePlatformAdmin();
    const [plans, organizations, subscriptions] = await Promise.all([
      prisma.subscriptionPlan.findMany({ orderBy: [{ active: "desc" }, { monthlyPrice: "asc" }], take: 100 }),
      prisma.organization.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, slug: true }, take: 500 }),
      prisma.subscription.findMany({
        include: {
          organization: { select: { id: true, name: true, slug: true } },
          plan: true,
          invoices: { orderBy: { createdAt: "desc" }, take: 12, include: { payments: { orderBy: { createdAt: "desc" }, take: 10 } } },
        },
        orderBy: { updatedAt: "desc" }, take: 100,
      }),
    ]);
    return NextResponse.json({
      plans: plans.map(plan => ({ ...plan, monthlyPrice: plan.monthlyPrice.toString(), annualPrice: plan.annualPrice.toString() })),
      organizations,
      subscriptions: subscriptions.map(subscription => ({
        ...subscription,
        startedAt: subscription.startedAt.toISOString(),
        currentPeriodStart: subscription.currentPeriodStart.toISOString(),
        currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
        trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
        cancelledAt: subscription.cancelledAt?.toISOString() ?? null,
        plan: { ...subscription.plan, monthlyPrice: subscription.plan.monthlyPrice.toString(), annualPrice: subscription.plan.annualPrice.toString() },
        invoices: subscription.invoices.map(invoice => ({
          ...invoice, amount: invoice.amount.toString(), periodStart: invoice.periodStart.toISOString(),
          periodEnd: invoice.periodEnd.toISOString(), dueAt: invoice.dueAt.toISOString(), paidAt: invoice.paidAt?.toISOString() ?? null,
          payments: invoice.payments.map(payment => ({ ...payment, amount: payment.amount.toString(), createdAt: payment.createdAt.toISOString() })),
        })),
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  try {
    const actor = await requirePlatformAdmin();
    const action = payload.action;

    if (action === "create_plan") {
      const code = typeof payload.code === "string" ? payload.code.trim().toUpperCase() : "";
      const name = typeof payload.name === "string" ? payload.name.trim() : "";
      const monthlyPrice = money(payload.monthlyPrice);
      const annualPrice = money(payload.annualPrice);
      const currencyCode = typeof payload.currencyCode === "string" ? payload.currencyCode.trim().toUpperCase() : "KES";
      const maxBranches = payload.maxBranches === "" || payload.maxBranches === null || payload.maxBranches === undefined ? null : Number(payload.maxBranches);
      const maxUsers = payload.maxUsers === "" || payload.maxUsers === null || payload.maxUsers === undefined ? null : Number(payload.maxUsers);
      const invoiceDueDays = payload.invoiceDueDays === undefined || payload.invoiceDueDays === "" ? 7 : Number(payload.invoiceDueDays);
      if (!/^[A-Z0-9_-]{2,40}$/.test(code) || !name || name.length > 100 || !monthlyPrice || !annualPrice ||
          !/^[A-Z]{3}$/.test(currencyCode) || (maxBranches !== null && (!Number.isInteger(maxBranches) || maxBranches < 1 || maxBranches > 100000)) ||
          (maxUsers !== null && (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 1000000)) || !Number.isInteger(invoiceDueDays) || invoiceDueDays < 0 || invoiceDueDays > 90) {
        return NextResponse.json({ error: "Enter a valid plan code, name, prices, currency and optional positive usage limits." }, { status: 400 });
      }
      const plan = await prisma.subscriptionPlan.create({ data: {
        code, name, description: typeof payload.description === "string" ? payload.description.trim().slice(0, 1000) : null,
        monthlyPrice, annualPrice, currencyCode, maxBranches, maxUsers, invoiceDueDays,
      } });
      return NextResponse.json({ plan: { ...plan, monthlyPrice: plan.monthlyPrice.toString(), annualPrice: plan.annualPrice.toString() } }, { status: 201 });
    }

    if (action === "assign_subscription") {
      const organizationId = typeof payload.organizationId === "string" ? payload.organizationId : "";
      const planId = typeof payload.planId === "string" ? payload.planId : "";
      const billingCycle = payload.billingCycle;
      const trialEndsAt = payload.trialEndsAt ? date(payload.trialEndsAt) : null;
      if (!organizationId || !planId || !Object.values(SubscriptionBillingCycle).includes(billingCycle as SubscriptionBillingCycle) ||
          (payload.trialEndsAt && !trialEndsAt)) {
        return NextResponse.json({ error: "Choose an organisation, plan and billing cycle; provide a valid optional trial end date." }, { status: 400 });
      }
      const [organization, plan] = await Promise.all([
        prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true, slug: true } }),
        prisma.subscriptionPlan.findFirst({ where: { id: planId, active: true } }),
      ]);
      if (!organization || !plan) return NextResponse.json({ error: "Organisation or active subscription plan not found." }, { status: 404 });
      const now = new Date();
      const cycle = billingCycle as SubscriptionBillingCycle;
      const status: SubscriptionStatus = trialEndsAt && trialEndsAt > now ? "TRIALING" : "PAST_DUE";
      const periodStart = status === "TRIALING" ? trialEndsAt as Date : now;
      const currentPeriodEnd = status === "TRIALING" ? periodStart : addCycle(periodStart, cycle);
      const subscription = await prisma.$transaction(async tx => {
        const saved = await tx.subscription.upsert({
          where: { organizationId },
          create: {
            organizationId, planId, billingCycle: cycle, status, currentPeriodStart: now,
            currentPeriodEnd, trialEndsAt, startedAt: now,
          },
          update: {
            planId, billingCycle: cycle, status, currentPeriodStart: now,
            currentPeriodEnd, trialEndsAt, cancelledAt: null, cancelAtPeriodEnd: false,
          },
        });
        if (status !== "TRIALING") {
          const periodEnd = addCycle(now, cycle);
          const dueAt = new Date(now.getTime() + plan.invoiceDueDays * 86400000);
          const invoiceNumber = "BK-" + organization.slug.toUpperCase().slice(0, 12) + "-" + now.toISOString().slice(0, 10).replace(/-/g, "");
          const existing = await tx.subscriptionInvoice.findFirst({
            where: { organizationId, subscriptionId: saved.id, periodStart: now, periodEnd },
            select: { id: true },
          });
          if (!existing) {
            const invoice = await tx.subscriptionInvoice.create({ data: {
              organizationId, subscriptionId: saved.id, invoiceNumber,
              amount: cycle === "ANNUAL" ? plan.annualPrice : plan.monthlyPrice,
              currencyCode: plan.currencyCode, periodStart: now, periodEnd, dueAt,
            } });
            await tx.auditEvent.create({ data: {
              organizationId, actorUserId: actor.userId, action: "platform.subscription.invoice_created",
              entityType: "SubscriptionInvoice", entityId: invoice.id,
              metadata: { invoiceNumber, amount: invoice.amount.toString(), periodStart: now.toISOString(), periodEnd: periodEnd.toISOString() },
            } });
          }
        }
        await tx.auditEvent.create({ data: {
          organizationId, actorUserId: actor.userId, action: "platform.subscription.assigned",
          entityType: "Subscription", entityId: saved.id,
          metadata: { planId, billingCycle: cycle, status, trialEndsAt: trialEndsAt?.toISOString() ?? null },
        } });
        return saved;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return NextResponse.json({ subscription: { id: subscription.id, status: subscription.status } }, { status: 201 });
    }

    if (action === "create_invoice") {
      const subscriptionId = typeof payload.subscriptionId === "string" ? payload.subscriptionId : "";
      const periodStart = date(payload.periodStart);
      const periodEnd = date(payload.periodEnd);
      const dueAt = date(payload.dueAt);
      if (!subscriptionId || !periodStart || !periodEnd || !dueAt || periodEnd <= periodStart) {
        return NextResponse.json({ error: "Enter a subscription and valid invoice period and due date." }, { status: 400 });
      }
      const subscription = await prisma.subscription.findUnique({ where: { id: subscriptionId }, include: { plan: true, organization: { select: { id: true, slug: true } } } });
      if (!subscription) return NextResponse.json({ error: "Subscription not found." }, { status: 404 });
      const amount = subscription.billingCycle === "ANNUAL" ? subscription.plan.annualPrice : subscription.plan.monthlyPrice;
      const invoiceNumber = "BK-" + subscription.organization.slug.toUpperCase().slice(0, 12) + "-" + Date.now().toString(36).toUpperCase();
      const invoice = await prisma.subscriptionInvoice.create({ data: {
        organizationId: subscription.organizationId, subscriptionId, invoiceNumber, amount,
        currencyCode: subscription.plan.currencyCode, periodStart, periodEnd, dueAt,
      } });
      await prisma.auditEvent.create({ data: {
        organizationId: subscription.organizationId, actorUserId: actor.userId, action: "platform.subscription.invoice_created",
        entityType: "SubscriptionInvoice", entityId: invoice.id,
        metadata: { invoiceNumber, amount: amount.toString(), periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString() },
      } });
      return NextResponse.json({ invoice: { id: invoice.id, invoiceNumber, amount: amount.toString() } }, { status: 201 });
    }

    if (action === "record_payment") {
      const invoiceId = typeof payload.invoiceId === "string" ? payload.invoiceId : "";
      const amount = money(payload.amount);
      const method = payload.method as PaymentMethod;
      const reference = typeof payload.reference === "string" ? payload.reference.trim() : "";
      const note = typeof payload.note === "string" ? payload.note.trim().slice(0, 500) : null;
      if (!invoiceId || !amount?.isPositive() || !PAYMENT_METHODS.has(method) || !reference || reference.length > 120) {
        return NextResponse.json({ error: "Enter a valid positive payment amount, method and provider/bank reference." }, { status: 400 });
      }
      const result = await prisma.$transaction(async tx => {
        const invoice = await tx.subscriptionInvoice.findUnique({ where: { id: invoiceId }, include: { payments: true } });
        if (!invoice || invoice.status === "VOID" || invoice.status === "PAID") throw new Error("INVOICE_NOT_PAYABLE");
        const alreadyPaid = invoice.payments.reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0));
        const remaining = invoice.amount.minus(alreadyPaid);
        if (amount.gt(remaining)) throw new Error("PAYMENT_EXCEEDS_BALANCE");
        const payment = await tx.subscriptionPayment.create({ data: {
          organizationId: invoice.organizationId, invoiceId, recordedById: actor.userId,
          amount, method, reference, note,
        } });
        const newPaid = alreadyPaid.plus(amount);
        const fullyPaid = newPaid.equals(invoice.amount);
        await tx.subscriptionInvoice.update({
          where: { id: invoice.id },
          data: { status: fullyPaid ? "PAID" : "PARTIALLY_PAID", paidAt: fullyPaid ? new Date() : null },
        });
        if (fullyPaid) {
          await tx.subscription.update({
            where: { id: invoice.subscriptionId },
            data: {
              status: "ACTIVE", currentPeriodStart: invoice.periodStart, currentPeriodEnd: invoice.periodEnd,
              trialEndsAt: null, cancelledAt: null, cancelAtPeriodEnd: false,
            },
          });
        } else {
          await tx.subscription.update({ where: { id: invoice.subscriptionId }, data: { status: "PAST_DUE" } });
        }
        await tx.auditEvent.create({ data: {
          organizationId: invoice.organizationId, actorUserId: actor.userId,
          action: "platform.subscription.payment_recorded", entityType: "SubscriptionInvoice", entityId: invoice.id,
          metadata: { paymentId: payment.id, amount: amount.toString(), method, reference, remaining: invoice.amount.minus(newPaid).toString() },
        } });
        return { paymentId: payment.id, remaining: invoice.amount.minus(newPaid).toString(), fullyPaid };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return NextResponse.json({ payment: result }, { status: 201 });
    }

    if (action === "set_subscription_status") {
      const subscriptionId = typeof payload.subscriptionId === "string" ? payload.subscriptionId : "";
      const status = payload.status as SubscriptionStatus;
      if (!subscriptionId || !Object.values(SubscriptionStatus).includes(status)) return NextResponse.json({ error: "Choose a valid subscription and status." }, { status: 400 });
      const subscription = await prisma.subscription.update({
        where: { id: subscriptionId },
        data: { status, cancelledAt: status === "CANCELLED" ? new Date() : null, cancelAtPeriodEnd: false },
      });
      await prisma.auditEvent.create({ data: {
        organizationId: subscription.organizationId, actorUserId: actor.userId, action: "platform.subscription.status_changed",
        entityType: "Subscription", entityId: subscription.id, metadata: { status },
      } });
      return NextResponse.json({ subscription: { id: subscription.id, status: subscription.status } });
    }

    if (action === "void_invoice") {
      const invoiceId = typeof payload.invoiceId === "string" ? payload.invoiceId : "";
      const invoice = await prisma.subscriptionInvoice.findUnique({ where: { id: invoiceId }, include: { payments: true } });
      if (!invoice) return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
      if (invoice.payments.length) return NextResponse.json({ error: "An invoice with recorded payments cannot be voided." }, { status: 409 });
      await prisma.subscriptionInvoice.update({ where: { id: invoice.id }, data: { status: "VOID" } });
      await prisma.auditEvent.create({ data: {
        organizationId: invoice.organizationId, actorUserId: actor.userId, action: "platform.subscription.invoice_voided",
        entityType: "SubscriptionInvoice", entityId: invoice.id, metadata: { invoiceNumber: invoice.invoiceNumber },
      } });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unknown billing action." }, { status: 400 });
  } catch (error) {
    if (error instanceof Error && error.message === "INVOICE_NOT_PAYABLE") return NextResponse.json({ error: "Invoice is not open for payment." }, { status: 409 });
    if (error instanceof Error && error.message === "PAYMENT_EXCEEDS_BALANCE") return NextResponse.json({ error: "Payment exceeds the invoice's remaining balance." }, { status: 409 });
    return errorResponse(error);
  }
}
