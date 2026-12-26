import { offlineNamespace, type OfflineOperation, type OfflineScope } from "./identity";

const DB_NAME = "barkalmo-pos-offline";
const DB_VERSION = 1;
const QUEUE = "queue";
const KEYS = "device-keys";

type StoredOperation = {
  id: string;
  namespace: string;
  kind: OfflineOperation["kind"];
  createdAt: string;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
  state: "PENDING" | "SYNCING";
};

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Offline storage is unavailable in this browser."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(QUEUE)) db.createObjectStore(QUEUE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: "namespace" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open offline storage."));
  });
}

async function deviceKey(db: IDBDatabase, namespace: string): Promise<CryptoKey> {
  const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
    const request = db.transaction(KEYS, "readonly").objectStore(KEYS).get(namespace);
    request.onsuccess = () => resolve(request.result?.key as CryptoKey | undefined);
    request.onerror = () => reject(request.error);
  });
  if (existing) return existing;
  const generated = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KEYS, "readwrite");
    tx.objectStore(KEYS).put({ namespace, key: generated });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Unable to store device encryption key."));
  });
  return generated;
}

export async function enqueueOfflineOperation<T>(scope: OfflineScope, operation: OfflineOperation<T>): Promise<void> {
  const namespace = offlineNamespace(scope);
  if (operation.namespace !== namespace) throw new Error("Offline operation belongs to a different organisation, branch or device.");
  const db = await openDatabase();
  try {
    const key = await deviceKey(db, namespace);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(operation.payload));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE, "readwrite");
      tx.objectStore(QUEUE).add({
        id: operation.id, namespace, kind: operation.kind, createdAt: operation.createdAt,
        iv: iv.buffer, ciphertext, state: "PENDING",
      } satisfies StoredOperation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("Unable to queue offline operation."));
    });
  } finally {
    db.close();
  }
}

export async function readPendingOfflineOperations<T = unknown>(scope: OfflineScope): Promise<OfflineOperation<T>[]> {
  const namespace = offlineNamespace(scope);
  const db = await openDatabase();
  try {
    const records = await new Promise<StoredOperation[]>((resolve, reject) => {
      const request = db.transaction(QUEUE, "readonly").objectStore(QUEUE).getAll();
      request.onsuccess = () => resolve((request.result as StoredOperation[]).filter(item => item.namespace === namespace && item.state === "PENDING"));
      request.onerror = () => reject(request.error);
    });
    const key = await deviceKey(db, namespace);
    const output: OfflineOperation<T>[] = [];
    for (const record of records) {
      const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, key, record.ciphertext);
      output.push({
        id: record.id, namespace, kind: record.kind, createdAt: record.createdAt,
        payload: JSON.parse(new TextDecoder().decode(plaintext)) as T,
      });
    }
    return output.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    db.close();
  }
}

/** Delete only after the receiving server confirms durable acceptance of this operation ID. */
export async function acknowledgeOfflineOperation(scope: OfflineScope, operationId: string): Promise<void> {
  const namespace = offlineNamespace(scope);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE, "readwrite");
      const store = tx.objectStore(QUEUE);
      const request = store.get(operationId);
      request.onsuccess = () => {
        const record = request.result as StoredOperation | undefined;
        if (!record || record.namespace !== namespace) {
          tx.abort();
          reject(new Error("Offline operation was not found in this device and branch."));
          return;
        }
        store.delete(operationId);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("Unable to acknowledge offline operation."));
    });
  } finally {
    db.close();
  }
}
