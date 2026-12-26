import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { mkdir, open, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_BODY_BYTES = 256 * 1024;
const ALLOWED_KINDS = new Set(["SALE_DRAFT", "CASH_MOVEMENT", "SHIFT_NOTE"]);

function sameSecret(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function encryptOperation(operation, dataKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(operation), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), ciphertext: ciphertext.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}
function decryptOperation(record, dataKey) {
  const decipher = createDecipheriv("aes-256-gcm", dataKey, Buffer.from(record.iv, "base64"));
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.ciphertext, "base64")), decipher.final()]).toString("utf8"));
}
function validOperation(value, branchScope, deviceId, idempotencyKey) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    typeof value.id === "string" && /^[A-Za-z0-9_-]{12,100}$/.test(value.id) &&
    value.id === idempotencyKey && value.namespace === branchScope + ":" + deviceId &&
    ALLOWED_KINDS.has(value.kind) &&
    typeof value.createdAt === "string" && !Number.isNaN(Date.parse(value.createdAt)) &&
    value.payload && typeof value.payload === "object" && !Array.isArray(value.payload);
}
async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Request body too large."), { statusCode: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("A valid JSON body is required."), { statusCode: 400 });
  }
}

/** Durable branch inbox. It acknowledges only after an encrypted journal record is fsynced. */
export async function createBranchServer({ branchScope, deviceTokens, dataDir, dataKey, allowedOrigin, tls, enableCloudSync = false, cloudSyncIntervalMs = 30000 }) {
  if (typeof branchScope !== "string" || !/^[A-Za-z0-9_-]{1,128}:[A-Za-z0-9_-]{1,128}$/.test(branchScope)) {
    throw new Error("A valid organisation:branch scope is required.");
  }
  if (!deviceTokens || typeof deviceTokens !== "object" || Array.isArray(deviceTokens) || !Object.keys(deviceTokens).length ||
      Object.entries(deviceTokens).some(([deviceId, token]) =>
        !/^[A-Za-z0-9_-]{1,128}$/.test(deviceId) || typeof token !== "string" || token.length < 32)) {
    throw new Error("At least one device-specific pairing token is required.");
  }
  let parsedOrigin;
  try {
    parsedOrigin = new URL(allowedOrigin);
  } catch {
    throw new Error("A single HTTPS cloud-app origin must be configured.");
  }
  if (parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== allowedOrigin) {
    throw new Error("The allowed cloud origin must be an HTTPS origin without a path.");
  }
  const key = Buffer.isBuffer(dataKey) ? dataKey : Buffer.from(dataKey ?? "", "base64");
  if (key.length !== 32) throw new Error("The branch journal encryption key must be 32 bytes.");

  const directory = resolve(dataDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const journalPath = join(directory, "operations.jsonl");
  const cloudAckPath = join(directory, "cloud-acks.jsonl");
  const records = new Map();
  const cloudAcknowledged = new Set();
  try {
    const existing = await readFile(journalPath, "utf8");
    for (const line of existing.split("\n")) {
      if (!line) continue;
      const record = JSON.parse(line);
      if (!record.namespace?.startsWith(branchScope + ":") ||
          typeof record.id !== "string" || typeof record.digest !== "string") {
        throw new Error("Branch journal contains an invalid or foreign record.");
      }
      const operation = decryptOperation(record, key);
      if (digest(operation) !== record.digest || operation.id !== record.id ||
          !operation.namespace.startsWith(branchScope + ":")) {
        throw new Error("Branch journal integrity check failed.");
      }
      const previous = records.get(record.id);
      if (previous && previous.digest !== record.digest) throw new Error("Branch journal contains an idempotency conflict.");
      records.set(record.id, record);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  try {
    const acknowledgements = await readFile(cloudAckPath, "utf8");
    for (const line of acknowledgements.split("\n")) {
      if (!line) continue;
      const item = JSON.parse(line);
      if (typeof item.operationId !== "string" || !records.has(item.operationId)) {
        throw new Error("Cloud acknowledgement journal contains an unknown operation.");
      }
      cloudAcknowledged.add(item.operationId);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  let appendChain = Promise.resolve();
  let cloudAckChain = Promise.resolve();
  let cloudSyncInFlight = null;
  const cloudSyncUrl = new URL("/api/offline/sync", allowedOrigin);

  async function syncCloudOnce(fetcher = fetch) {
    if (cloudSyncInFlight) return cloudSyncInFlight;
    cloudSyncInFlight = (async () => {
      let acknowledgedCount = 0;
      const pendingByDevice = new Map();
      for (const record of records.values()) {
        if (cloudAcknowledged.has(record.id)) continue;
        const operation = decryptOperation(record, key);
        const deviceId = operation.namespace.slice(branchScope.length + 1);
        if (!deviceTokens[deviceId]) continue;
        if (!pendingByDevice.has(deviceId)) pendingByDevice.set(deviceId, []);
        pendingByDevice.get(deviceId).push(operation);
      }
      for (const [deviceId, operations] of pendingByDevice) {
        const token = deviceTokens[deviceId];
        for (let offset = 0; offset < operations.length; offset += 25) {
          const batch = operations.slice(offset, offset + 25);
          let response;
          try {
            response = await fetcher(cloudSyncUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
              body: JSON.stringify({ operations: batch }),
              signal: AbortSignal.timeout(10000),
            });
          } catch {
            continue;
          }
          if (!response.ok && response.status !== 207) continue;
          let result;
          try { result = await response.json(); } catch { continue; }
          if (!Array.isArray(result?.accepted)) continue;
          const acceptedIds = new Set(result.accepted.filter(id => typeof id === "string"));
          for (const operation of batch) {
            if (!acceptedIds.has(operation.id) || cloudAcknowledged.has(operation.id)) continue;
            const durableAck = cloudAckChain.then(async () => {
              if (cloudAcknowledged.has(operation.id)) return;
              const file = await open(cloudAckPath, "a", 0o600);
              try {
                await file.writeFile(JSON.stringify({ operationId: operation.id, acknowledgedAt: new Date().toISOString() }) + "\n", "utf8");
                await file.sync();
              } finally { await file.close(); }
              cloudAcknowledged.add(operation.id);
            });
            cloudAckChain = durableAck.catch(() => {});
            await durableAck;
            acknowledgedCount += 1;
          }
        }
      }
      return { acknowledged: acknowledgedCount, pending: records.size - cloudAcknowledged.size };
    })().finally(() => { cloudSyncInFlight = null; });
    return cloudSyncInFlight;
  }

  const serverOptions = tls ? { key: tls.key, cert: tls.cert } : {};
  const createServer = tls ? createHttpsServer : createHttpServer;
  const server = createServer(serverOptions, async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Vary", "Origin");
    const origin = request.headers.origin;
    if (origin && origin !== allowedOrigin) {
      response.writeHead(403).end();
      return;
    }
    if (origin === allowedOrigin) response.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    if (request.method === "OPTIONS") {
      if (origin !== allowedOrigin) {
        response.writeHead(403).end();
        return;
      }
      const preflightHeaders = {
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key",
        "Access-Control-Max-Age": "300",
      };
      if (request.headers["access-control-request-private-network"] === "true") {
        preflightHeaders["Access-Control-Allow-Private-Network"] = "true";
      }
      response.writeHead(204, preflightHeaders).end();
      return;
    }
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/sync") {
      response.writeHead(404).end();
      return;
    }

    const authorization = request.headers.authorization ?? "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const authenticatedDeviceId = Object.entries(deviceTokens)
      .find(([, expected]) => sameSecret(supplied, expected))?.[0];
    if (!authenticatedDeviceId) {
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "Authentication required." }));
      return;
    }
    const idempotencyKey = request.headers["idempotency-key"];
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{12,100}$/.test(idempotencyKey)) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "A valid idempotency key is required." }));
      return;
    }

    try {
      const operation = await readJsonBody(request);
      if (!validOperation(operation, branchScope, authenticatedDeviceId, idempotencyKey)) {
        response.writeHead(422, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "Operation does not match this paired branch device." }));
        return;
      }
      const operationDigest = digest(operation);
      const durableWrite = appendChain.then(async () => {
        const existingRecord = records.get(operation.id);
        if (existingRecord && existingRecord.digest !== operationDigest) {
          throw Object.assign(new Error("Idempotency key was already used for different content."), { statusCode: 409 });
        }
        if (!existingRecord) {
          const record = {
            id: operation.id,
            namespace: operation.namespace,
            kind: operation.kind,
            createdAt: operation.createdAt,
            digest: operationDigest,
            ...encryptOperation(operation, key),
          };
          const line = JSON.stringify(record) + "\n";
          const file = await open(journalPath, "a", 0o600);
          try {
            await file.writeFile(line, "utf8");
            await file.sync();
          } finally {
            await file.close();
          }
          records.set(operation.id, record);
        }
      });
      appendChain = durableWrite.catch(() => {});
      await durableWrite;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ operationId: operation.id, accepted: true }));
      if (enableCloudSync) void syncCloudOnce();
    } catch (error) {
      response.writeHead(error?.statusCode ?? 500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: error?.statusCode ? error.message : "Unable to durably store operation." }));
    }
  });

  const syncInterval = enableCloudSync ? setInterval(() => { void syncCloudOnce(); }, cloudSyncIntervalMs) : null;
  syncInterval?.unref?.();
  if (enableCloudSync) void syncCloudOnce();

  return {
    server,
    journalPath,
    cloudAckPath,
    syncCloudOnce,
    close: () => new Promise((resolveClose, reject) => {
      if (syncInterval) clearInterval(syncInterval);
      server.close(error => error ? reject(error) : resolveClose());
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const branchScope = process.env.BARKALMO_OFFLINE_BRANCH_SCOPE;
  let deviceTokens;
  try {
    deviceTokens = JSON.parse(process.env.BARKALMO_LAN_DEVICE_TOKENS ?? "{}");
  } catch {
    throw new Error("BARKALMO_LAN_DEVICE_TOKENS must be valid JSON.");
  }
  const dataDir = process.env.BARKALMO_OFFLINE_DATA_DIR ?? "./barkalmo-offline-data";
  const host = process.env.BARKALMO_LAN_HOST ?? "0.0.0.0";
  const port = Number(process.env.BARKALMO_LAN_PORT ?? "8787");
  const certPath = process.env.BARKALMO_LAN_TLS_CERT;
  const keyPath = process.env.BARKALMO_LAN_TLS_KEY;
  const allowedOrigin = process.env.BARKALMO_ALLOWED_ORIGIN;
  const dataKey = process.env.BARKALMO_LAN_DATA_KEY;
  if (!certPath || !keyPath) throw new Error("TLS certificate and private-key files are required; plain HTTP is not supported.");
  const [cert, privateKey] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  const instance = await createBranchServer({
    branchScope, deviceTokens, dataDir, dataKey, allowedOrigin,
    tls: { cert, key: privateKey },
    enableCloudSync: true,
  });
  instance.server.listen(port, host, () => {
    process.stdout.write("Barkalmo branch inbox listening securely on " + host + ":" + port + "\n");
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, async () => {
      await instance.close();
      process.exit(0);
    });
  }
}
