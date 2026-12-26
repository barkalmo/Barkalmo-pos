import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { hashSessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowedKinds = new Set(["SALE_DRAFT", "CASH_MOVEMENT", "SHIFT_NOTE"]);
const operationIdPattern = /^[A-Za-z0-9_-]{12,100}$/;
const maxBatchSize = 25;
const maxBodyBytes = 1024 * 1024;

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function validOperation(value: unknown, namespace: string) {
  if (!isRecord(value) || !operationIdPattern.test(String(value.id ?? "")) ||
      value.namespace !== namespace || typeof value.kind !== "string" || !allowedKinds.has(value.kind) ||
      typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt)) ||
      !isRecord(value.payload)) return false;
  return true;
}

export async function POST(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || token.length > 256) return NextResponse.json({ error: "Device authentication required." }, { status: 401 });

  const credential = await prisma.offlineDeviceCredential.findFirst({
    where: {
      tokenHash: hashSessionToken(token),
      revokedAt: null,
      device: { status: "ACTIVE" },
      branch: { status: "ACTIVE" },
      organization: { status: "ACTIVE" },
    },
    select: {
      id: true, organizationId: true, branchId: true, deviceId: true,
    },
  });
  if (!credential) return NextResponse.json({ error: "Device pairing is invalid or revoked." }, { status: 401 });

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > maxBodyBytes) return NextResponse.json({ error: "Sync batch is too large." }, { status: 413 });
  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > maxBodyBytes) return NextResponse.json({ error: "Sync batch is too large." }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
  }
  if (!isRecord(body) || !Array.isArray(body.operations) || body.operations.length < 1 || body.operations.length > maxBatchSize) {
    return NextResponse.json({ error: "Provide between 1 and 25 offline operations." }, { status: 400 });
  }

  const namespace = `${credential.organizationId}:${credential.branchId}:${credential.deviceId}`;
  const accepted: string[] = [];
  const conflicts: Array<{ operationId: string; reason: string }> = [];
  for (const operation of body.operations) {
    if (!validOperation(operation, namespace)) {
      conflicts.push({ operationId: isRecord(operation) ? String(operation.id ?? "unknown").slice(0, 100) : "unknown", reason: "Operation does not belong to this paired device or has an unsupported format." });
      continue;
    }
    const operationDigest = digest(operation);
    const existing = await prisma.offlineOperation.findUnique({ where: { operationId: operation.id as string } });
    if (existing) {
      if (existing.digest === operationDigest &&
          existing.organizationId === credential.organizationId &&
          existing.branchId === credential.branchId &&
          existing.deviceId === credential.deviceId) {
        accepted.push(operation.id as string);
      } else {
        conflicts.push({ operationId: operation.id as string, reason: "This operation ID was already accepted with different content or scope." });
      }
      continue;
    }

    try {
      await prisma.$transaction(async tx => {
        await tx.offlineOperation.create({
          data: {
            operationId: operation.id as string,
            organizationId: credential.organizationId,
            branchId: credential.branchId,
            deviceId: credential.deviceId,
            kind: operation.kind as string,
            digest: operationDigest,
            payload: operation.payload as object,
          },
        });
        await tx.auditEvent.create({
          data: {
            organizationId: credential.organizationId,
            branchId: credential.branchId,
            action: "offline.operation.received",
            entityType: "OfflineOperation",
            entityId: operation.id as string,
            metadata: { operationId: operation.id, kind: operation.kind, deviceId: credential.deviceId },
          },
        });
      });
      accepted.push(operation.id as string);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        const raced = await prisma.offlineOperation.findUnique({ where: { operationId: operation.id as string } });
        if (raced?.digest === operationDigest &&
            raced.organizationId === credential.organizationId &&
            raced.branchId === credential.branchId &&
            raced.deviceId === credential.deviceId) {
          accepted.push(operation.id as string);
        } else {
          conflicts.push({ operationId: operation.id as string, reason: "Concurrent operation ID conflict." });
        }
      } else {
        return NextResponse.json({ error: "Cloud inbox could not durably store the sync batch.", accepted, conflicts }, { status: 503 });
      }
    }
  }

  await prisma.offlineDeviceCredential.updateMany({
    where: { id: credential.id, revokedAt: null },
    data: { lastUsedAt: new Date() },
  });
  return NextResponse.json({ accepted, conflicts, pendingCount: accepted.length }, {
    status: conflicts.length ? 207 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
