export type OfflineStorageMode = "DEVICE" | "BRANCH_LAN" | "HYBRID";

export type OfflineScope = {
  organizationId: string;
  branchId: string;
  deviceId: string;
};

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Stable namespace prevents one organisation, branch or terminal reading another's local records. */
export function offlineNamespace(scope: OfflineScope): string {
  for (const [label, value] of Object.entries(scope)) {
    if (!SAFE_ID.test(value)) throw new Error(`Invalid offline ${label}.`);
  }
  return [scope.organizationId, scope.branchId, scope.deviceId].join(":");
}

export type OfflineOperation<T = unknown> = {
  id: string;
  namespace: string;
  kind: "SALE_DRAFT" | "CASH_MOVEMENT" | "SHIFT_NOTE";
  createdAt: string;
  payload: T;
};

export function createOfflineOperation<T>(
  scope: OfflineScope,
  kind: OfflineOperation<T>["kind"],
  payload: T,
): OfflineOperation<T> {
  return {
    id: crypto.randomUUID(),
    namespace: offlineNamespace(scope),
    kind,
    createdAt: new Date().toISOString(),
    payload,
  };
}

/** Offline sales are drafts until the cloud or authorised branch server validates and accepts them. */
export function isExternalPaymentMethod(method: string): boolean {
  return ["CARD", "MOBILE_MONEY", "BANK_TRANSFER"].includes(method);
}
