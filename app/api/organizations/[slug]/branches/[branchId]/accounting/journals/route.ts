import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "accounting.read") && !hasPermission(actor.permissions, "accounting.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const entries = await prisma.journalEntry.findMany({ where: { organizationId: actor.organizationId, branchId: actor.branchId }, orderBy: { entryDate: "desc" }, take: 100, include: { lines: { include: { account: { select: { code: true, name: true, type: true } } } } } });
    return NextResponse.json({ entries: entries.map(e => ({ id: e.id, reference: e.reference, description: e.description, entryDate: e.entryDate.toISOString().slice(0,10), status: e.status, lines: e.lines.map(l => ({ account: l.account, description: l.description, debit: l.debit.toString(), credit: l.credit.toString() })) })) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load journal entries" }, { status: 500 });
  }
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "accounting.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const reference = typeof body.reference === "string" ? body.reference.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const dateText = typeof body.entryDate === "string" ? body.entryDate : "";
    const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? new Date(dateText + "T00:00:00.000Z") : null;
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (reference.length < 2 || reference.length > 80 || description.length < 2 || description.length > 500 || !entryDate || entryDate.toISOString().slice(0,10) !== dateText || rawLines.length < 2 || rawLines.length > 30) return NextResponse.json({ error: "Provide a reference, description, date and at least two journal lines." }, { status: 400 });
    const lines = rawLines.map((line: any) => {
      const debit = typeof line.debit === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(line.debit) ? new Prisma.Decimal(line.debit) : new Prisma.Decimal(-1);
      const credit = typeof line.credit === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(line.credit) ? new Prisma.Decimal(line.credit) : new Prisma.Decimal(-1);
      return { accountId: typeof line.accountId === "string" ? line.accountId : "", debit, credit, description: typeof line.description === "string" ? line.description.trim().slice(0,240) : null };
    });
    if (lines.some(l => !l.accountId || l.debit.isNegative() || l.credit.isNegative() || (l.debit.isZero() === l.credit.isZero())) || !lines.some(l => l.debit.isPositive()) || !lines.some(l => l.credit.isPositive())) return NextResponse.json({ error: "Each journal line must contain either a positive debit or a positive credit, not both." }, { status: 400 });
    const debitTotal = lines.reduce((s,l)=>s.plus(l.debit),new Prisma.Decimal(0));
    const creditTotal = lines.reduce((s,l)=>s.plus(l.credit),new Prisma.Decimal(0));
    if (!debitTotal.equals(creditTotal)) return NextResponse.json({ error: "Journal is not balanced: total debits must equal total credits." }, { status: 400 });
    const accounts = await prisma.account.findMany({ where: { organizationId: actor.organizationId, active: true, id: { in: [...new Set(lines.map(l=>l.accountId))] } }, select: { id: true } });
    if (accounts.length !== new Set(lines.map(l=>l.accountId)).size) return NextResponse.json({ error: "One or more accounts are not active in this organisation." }, { status: 400 });
    const entry = await prisma.$transaction(async tx => {
      const created = await tx.journalEntry.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, reference, description, entryDate, createdById: actor.userId, lines: { create: lines } }, include: { lines: { include: { account: { select: { code: true, name: true } } } } } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "accounting.journal.posted", entityType: "JournalEntry", entityId: created.id, metadata: { reference, debitTotal: debitTotal.toString(), creditTotal: creditTotal.toString(), lines: lines.length } } });
      return created;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ entry: { id: entry.id, reference: entry.reference, description: entry.description, lines: entry.lines.map(l=>({ account: l.account, debit: l.debit.toString(), credit: l.credit.toString() })) } }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That journal reference already exists." }, { status: 409 });
    return NextResponse.json({ error: "Unable to post journal entry" }, { status: 500 });
  }
}
