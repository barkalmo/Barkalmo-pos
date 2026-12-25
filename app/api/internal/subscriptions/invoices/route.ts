import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, SubscriptionBillingCycle } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const expected = process.env.CRON_SECRET ?? "";
  const header = request.headers.get("authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}
function nextPeriodEnd(start: Date, cycle: SubscriptionBillingCycle) {
  const end = new Date(start);
  if (cycle === "ANNUAL") end.setUTCFullYear(end.getUTCFullYear() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  try {
    const due = await prisma.subscription.findMany({
      where: { status: { in: ["ACTIVE", "TRIALING", "PAST_DUE"] }, currentPeriodEnd: { lte: now } },
      include: { plan: true, organization: { select: { id: true, slug: true } } },
      orderBy: { currentPeriodEnd: "asc" },
      take: 100,
    });
    let created = 0;
    let alreadyExists = 0;
    let markedOverdue = 0;
    const overdueInvoices = await prisma.subscriptionInvoice.findMany({
      where: { status: { in: ["OPEN", "PARTIALLY_PAID"] }, dueAt: { lte: now } },
      select: { id: true, organizationId: true, subscriptionId: true, invoiceNumber: true },
      take: 250,
    });
    for (const invoice of overdueInvoices) {
      const changed = await prisma.$transaction(async tx => {
        const updated = await tx.subscriptionInvoice.updateMany({
          where: { id: invoice.id, status: { in: ["OPEN", "PARTIALLY_PAID"] }, dueAt: { lte: now } },
          data: { status: "OVERDUE" },
        });
        if (updated.count !== 1) return false;
        await tx.subscription.updateMany({
          where: { id: invoice.subscriptionId, organizationId: invoice.organizationId, status: { not: "CANCELLED" } },
          data: { status: "PAST_DUE" },
        });
        await tx.auditEvent.create({ data: {
          organizationId: invoice.organizationId, action: "platform.subscription.invoice_overdue",
          entityType: "SubscriptionInvoice", entityId: invoice.id,
          metadata: { invoiceNumber: invoice.invoiceNumber },
        } });
        return true;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      if (changed) markedOverdue += 1;
    }
    for (const subscription of due) {
      const periodStart = subscription.currentPeriodEnd;
      const periodEnd = nextPeriodEnd(periodStart, subscription.billingCycle);
      const dueAt = new Date(periodStart.getTime() + subscription.plan.invoiceDueDays * 86400000);
      const invoiceNumber = "BK-" + subscription.organization.slug.toUpperCase().slice(0, 12) + "-" + periodStart.toISOString().slice(0, 10).replace(/-/g, "");
      try {
        const outcome = await prisma.$transaction(async tx => {
          const outstanding = await tx.subscriptionInvoice.findFirst({
            where: {
              organizationId: subscription.organizationId, subscriptionId: subscription.id,
              status: { in: ["OPEN", "PARTIALLY_PAID", "OVERDUE"] },
            },
            select: { id: true },
          });
          if (outstanding) return { created: false, overdue: false };
          let invoice = await tx.subscriptionInvoice.findFirst({
            where: {
              organizationId: subscription.organizationId, subscriptionId: subscription.id,
              periodStart, periodEnd,
            },
          });
          if (!invoice) {
            invoice = await tx.subscriptionInvoice.create({ data: {
              organizationId: subscription.organizationId, subscriptionId: subscription.id,
              invoiceNumber, amount: subscription.billingCycle === "ANNUAL" ? subscription.plan.annualPrice : subscription.plan.monthlyPrice,
              currencyCode: subscription.plan.currencyCode, periodStart, periodEnd, dueAt,
            } });
            await tx.auditEvent.create({ data: {
              organizationId: subscription.organizationId, action: "platform.subscription.recurring_invoice_created",
              entityType: "SubscriptionInvoice", entityId: invoice.id,
              metadata: { invoiceNumber, periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString() },
            } });
            return { created: true, overdue: false };
          }
          if ((invoice.status === "OPEN" || invoice.status === "PARTIALLY_PAID") && invoice.dueAt <= now) {
            await tx.subscriptionInvoice.update({ where: { id: invoice.id }, data: { status: "OVERDUE" } });
            await tx.subscription.update({ where: { id: subscription.id }, data: { status: "PAST_DUE" } });
            return { created: false, overdue: true };
          }
          return { created: false, overdue: false };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
        if (outcome.created) created += 1;
        else if (outcome.overdue) markedOverdue += 1;
        else alreadyExists += 1;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
          alreadyExists += 1;
          continue;
        }
        throw error;
      }
    }
    return NextResponse.json({ processed: due.length, created, alreadyExists, markedOverdue, timestamp: now.toISOString() });
  } catch {
    return NextResponse.json({ error: "Unable to generate recurring subscription invoices." }, { status: 500 });
  }
}
