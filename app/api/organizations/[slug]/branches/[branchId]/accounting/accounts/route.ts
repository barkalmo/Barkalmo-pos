import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const types = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] as const;
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "accounting.read") && !hasPermission(actor.permissions, "accounting.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const defaults = [
      ["1000","Cash at bank","ASSET"],["1100","Accounts receivable","ASSET"],["2000","Accounts payable","LIABILITY"],
      ["2200","Payroll deductions payable","LIABILITY"],["3000","Owner equity","EQUITY"],["4000","Sales revenue","INCOME"],
      ["5000","Cost of goods sold","EXPENSE"],["6000","Salaries and wages","EXPENSE"],
    ] as const;
    await Promise.all(defaults.map(([code,name,type])=>prisma.account.upsert({
      where: { organizationId_code: { organizationId: actor.organizationId, code } },
      create: { organizationId: actor.organizationId, code, name, type },
      update: {},
    })));
    const accounts = await prisma.account.findMany({ where: { organizationId: actor.organizationId }, orderBy: { code: "asc" } });
    return NextResponse.json({ accounts, canManage: hasPermission(actor.permissions, "accounting.manage") });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load chart of accounts" }, { status: 500 });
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
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const type = body.type;
    if (!/^[A-Z0-9_-]{2,20}$/.test(code) || name.length < 2 || name.length > 100 || !types.includes(type as typeof types[number])) return NextResponse.json({ error: "Provide a valid account code, name and account type." }, { status: 400 });
    const account = await prisma.account.create({ data: { organizationId: actor.organizationId, code, name, type: type as typeof types[number] } });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "accounting.account.created", entityType: "Account", entityId: account.id, metadata: { code, type: type as typeof types[number] } } });
    return NextResponse.json({ account }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return NextResponse.json({ error: "That account code already exists." }, { status: 409 });
    return NextResponse.json({ error: "Unable to create account" }, { status: 500 });
  }
}
