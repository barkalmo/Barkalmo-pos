import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { mkdir, open, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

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
    value.id === idempotencyKey && value.namespace === `${branchScope}:${deviceId}` &&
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
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("A valid JSON body is required."), { statusCode: 400 }); }
}

/** Durable branch inbox. It acknowledges only after an encrypted journal record is fsynced. */
export async function createBranchServer({ token, namespace, dataDir, dataKey, allowedOrigin, tls }) {
  if (typeof token !== "string" || token.length < 32) throw new Error("A strong branch pairing token is required.");
  if (typeof namespace !== "string" || !/^[A-Za-z0-9_-]{1,128}:[A-Za-z0-9_-]{1,128}:[A-Za-z0-9_-]{1,128}$/.test(namespace)) throw new Error("A valid organisation:branch:device namespace is required.");
  if (typeof allowedOrigin !== "string" || !/^https:\/\//.test(allowedOrigin)) throw new Error("A single HTTPS cloud-app origin must be configured.");
  const key = Buffer.isBuffer(dataKey) ? dataKey : Buffer.from(dataKey ?? "", "base64");
  if (key.length !== 32) throw new Error("The branch journal encryption key must be 32 bytes.");
  const directory = resolve(dataDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const journalPath = join(directory, "operations.jsonl");
  const records = new Map();
  try {
    const existing = await readFile(journalPath, "utf8");
    for (const line of existing.split("\n")) {
      if (!line) continue;
      const record = JSON.parse(line);
      if (!record.namespace?.startsWith(`${branchScope}:`) || typeof record.id !== "string" || typeof record.digest !== "string") throw new Error("Branch journal contains an invalid or foreign record.");
      const operation = decryptOperation(record, key);
      if (digest(operation) !== record.digest || operation.id !== record.id || !operation.namespace.startsWith(`${branchScope}:`)) throw new Error("Branch journal integrity check failed.");
      const previous = records.get(record.id);
      if (previous && previous.digest !== record.digest) throw new Error("Branch journal contains an idempotency conflict.");
      records.set(record.id, record);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  let appendChain = Promise.resolve();
  const serverOptions = tls ? { key: tls.key, cert: tls.cert } : undefined;
  const createServer = serverOptions ? createHttpsServer : createHttpServer;
  const server = createServer(serverOptions ?? {}, async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Vary", "Origin");
    const origin = request.headers.origin;
    if (origin && origin !== allowedOrigin) { response.writeHead(403).end(); return; }
    if (origin === allowedOrigin) response.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    if (request.method === "OPTIONS") {
      if (origin !== allowedOrigin) { response.writeHead(403).end(); return; }
      response.writeHead(204, { "Access-Control-Allow-Methods": "POST, GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key", "Access-Control-Max-Age": "300", ...(request.headers["access-control-request-private-network"] === "true" ? { "Access-Control-Allow-Private-Network": "true" } : {}) }).end();
      return;
    }
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/sync") { response.writeHead(404).end(); return; }
    const authorization = request.headers.authorization ?? "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!sameSecret(supplied, token)) {
      response.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Authentication required." }));
      return;
    }
    const idempotencyKey = request.headers["idempotency-key"];
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{12,100}$/.test(idempotencyKey)) {
      response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "A valid idempotency key is required." }));
      return;
    }
    try {
      const operation = await readJsonBody(request);
      if (!validOperation(operation, branchScope, authenticatedDeviceId, idempotencyKey)) {
        response.writeHead(422, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Operation does not match this branch device." }));
        return;
      }
      const operationDigest = digest(operation);
      const durableWrite = appendChain.then(async () => {
        const existing = records.get(operation.id);
        if (existing && existing.digest !== operationDigest) {
          throw Object.assign(new Error("Idempotency key was already used for different content."), { statusCode: 409 });
        }
        if (!existing) {
          const record = { id: operation.id, namespace: operation.namespace, kind: operation.kind, createdAt: operation.createdAt, digest: operationDigest, ...encryptOperation(operation, key) };
          const line = JSON.stringify(record) + "\\n";
          const file = await open(journalPath, "a", 0o600);
          try { await file.writeFile(line, "utf8"); await file.sync(); }
          finally { await file.close(); }
          records.set(operation.id, record);
        }
      });
      appendChain = durableWrite.catch(() => {});
      await durableWrite;
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ operationId: operation.id, accepted: true }));
    } catch (error) {
      response.writeHead(error?.statusCode ?? 500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: error?.statusCode ? error.message : "Unable to durably store operation." }));
    }
  });
  return { server, journalPath, close: () => new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose())) };
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href) {
  const token = process.env.BARKALMO_LAN_TOKEN;
  const branchScope = process.env.BARKALMO_OFFLINE_BRANCH_SCOPE;\n  let deviceTokens;\n  try { deviceTokens = JSON.parse(process.env.BARKALMO_LAN_DEVICE_TOKENS ?? "{}"); }\n  catch { throw new Error("BARKALMO_LAN_DEVICE_TOKENS must be valid JSON."); }
  const dataDir = process.env.BARKALMO_OFFLINE_DATA_DIR ?? "./barkalmo-offline-data";
  const host = process.env.BARKALMO_LAN_HOST ?? "0.0.0.0";
  const port = Number(process.env.BARKALMO_LAN_PORT ?? "8787");
  const certPath = process.env.BARKALMO_LAN_TLS_CERT;
  const keyPath = process.env.BARKALMO_LAN_TLS_KEY;
  const allowedOrigin = process.env.BARKALMO_ALLOWED_ORIGIN;
  const dataKey = process.env.BARKALMO_LAN_DATA_KEY;
  if (!certPath || !keyPath) throw new Error("TLS certificate and private-key files are required; plain HTTP is not supported.");
  const [cert, privateKey] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  const instance = await createBranchServer({ branchScope, deviceTokens, dataDir, dataKey, allowedOrigin, tls: { cert, key: privateKey } });
  instance.server.listen(port, host, () => process.stdout.write(`Barkalmo branch inbox listening securely on ${host}:${port}\n`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await instance.close(); process.exit(0); });
}
