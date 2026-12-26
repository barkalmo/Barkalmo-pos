import { acknowledgeOfflineOperation, readPendingOfflineOperations } from "./indexeddb-store";
import type { OfflineOperation, OfflineScope } from "./identity";

const BATCH_SIZE = 25;
const SYNC_ENDPOINT = "/api/offline/sync";

export type CloudSyncResult = {
  accepted: number;
  pending: number;
  conflicts: Array<{ operationId: string; reason: string }>;
};

/**
 * Upload locally durable operations to the authenticated cloud inbox.
 * The pairing token is supplied by the caller and is never written by this module.
 * Local queue records are deleted only for IDs explicitly acknowledged by the cloud.
 */
export async function syncPendingOperationsToCloud(
  scope: OfflineScope,
  pairingToken: string,
  fetcher: typeof fetch = fetch,
): Promise<CloudSyncResult> {
  if (!pairingToken || pairingToken.length > 256) throw new Error("A valid paired-device token is required.");
  const pending = await readPendingOfflineOperations(scope);
  const conflicts: CloudSyncResult["conflicts"] = [];
  let acceptedCount = 0;

  for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
    const batch = pending.slice(offset, offset + BATCH_SIZE);
    const response = await fetcher(SYNC_ENDPOINT, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pairingToken}`,
      },
      body: JSON.stringify({ operations: batch }),
    });
    if (!response.ok && response.status !== 207) {
      throw new Error(`Cloud sync failed (${response.status}). Local operations remain queued.`);
    }
    const result = await response.json() as {
      accepted?: unknown;
      conflicts?: unknown;
    };
    if (!Array.isArray(result.accepted) || !Array.isArray(result.conflicts)) {
      throw new Error("Cloud sync returned an invalid acknowledgement. Local operations remain queued.");
    }
    const acceptedIds = new Set(result.accepted.filter((id): id is string => typeof id === "string"));
    for (const operation of batch) {
      if (acceptedIds.has(operation.id)) {
        await acknowledgeOfflineOperation(scope, operation.id);
        acceptedCount += 1;
      }
    }
    for (const conflict of result.conflicts) {
      if (conflict && typeof conflict === "object" &&
          "operationId" in conflict && "reason" in conflict &&
          typeof conflict.operationId === "string" && typeof conflict.reason === "string") {
        conflicts.push({ operationId: conflict.operationId, reason: conflict.reason });
      }
    }
  }
  return { accepted: acceptedCount, pending: pending.length - acceptedCount, conflicts };
}

/**
 * Retry after browser connectivity returns and periodically while online.
 * The token provider should return a token held in the active device session,
 * not one read from an unencrypted browser storage location.
 */
export function startCloudSyncOnReconnect(
  scope: OfflineScope,
  getPairingToken: () => Promise<string | null>,
  onResult?: (result: CloudSyncResult | { error: string }) => void,
  intervalMs = 30_000,
): () => void {
  if (typeof window === "undefined") return () => {};
  let stopped = false;
  let running = false;

  const sync = async () => {
    if (stopped || running || !navigator.onLine) return;
    running = true;
    try {
      const token = await getPairingToken();
      if (!token || stopped) return;
      const result = await syncPendingOperationsToCloud(scope, token);
      if (!stopped) onResult?.(result);
    } catch (error) {
      if (!stopped) onResult?.({ error: error instanceof Error ? error.message : "Offline sync failed." });
    } finally {
      running = false;
    }
  };

  window.addEventListener("online", sync);
  void sync();
  const interval = window.setInterval(sync, intervalMs);
  return () => {
    stopped = true;
    window.removeEventListener("online", sync);
    window.clearInterval(interval);
  };
}
