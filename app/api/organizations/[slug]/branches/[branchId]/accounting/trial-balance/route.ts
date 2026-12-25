import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "accounting.read") && !hasPermission(actor.permissions, "accounting.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const lines = await prisma.journalLine.findMany({
      where: { journalEntry: { organizationId: actor.organizationId, branchId: actor.branchId, status: "POSTED" } },
      select: { debit: true, credit: true, account: { select: { id: true, code: true, name: true, type: true } } },
    });
    const totals = new Map<string,{account:{id:string;code:string;name:string;type:string};debit:Prisma.Decimal;credit:Prisma.Decimal}>();
    for (const line of lines) {
      const current = totals.get(line.account.id) ?? { account: line.account, debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) };
      current.debit = current.debit.plus(line.debit);
      current.credit = current.credit.plus(line.credit);
      totals.set(line.account.id,current);
    }
    const accounts = [...totals.values()].sort((a,b)=>a.account.code.localeCompare(b.account.code)).map(item=>{
      const debitNormal = item.account.type === "ASSET" || item.account.type === "EXPENSE";
      const balance = debitNormal ? item.debit.minus(item.credit) : item.credit.minus(item.debit);
      return { ...item.account, debit: item.debit.toString(), credit: item.credit.toString(), balance: balance.toString() };
    });
    const debitTotal = lines.reduce((sum,line)=>sum.plus(line.debit),new Prisma.Decimal(0));
    const creditTotal = lines.reduce((sum,line)=>sum.plus(line.credit),new Prisma.Decimal(0));
    return NextResponse.json({ accounts, debitTotal: debitTotal.toString(), creditTotal: creditTotal.toString(), balanced: debitTotal.equals(creditTotal) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to calculate branch trial balance" }, { status: 500 });
  }
}
