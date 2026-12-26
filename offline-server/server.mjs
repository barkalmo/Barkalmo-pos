import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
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

function validOperation(value, namespace, idempotencyKey) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    typeof value.id === "string" && /^[A-Za-z0-9_-]{12,100}$/.test(value.id) &&
    value.id === idempotencyKey && value.namespace === namespace &&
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

/**
 * Branch-local durable inbox. It stores encrypted-at-rest client payloads only when
 * the client encrypts them; this service does not claim cloud validation or posting.
 */
export async function createBranchServer({ token, namespace, dataDir }) {
  if (typeof token !== "string" || token.length < 32) throw new Error("BARKALMO_LAN_TOKEN must be at least 32 characters.");
  if (typeof namespace !== "string" || !/^[A-Za-z0-9_-]{1,128}:[A-Za-z0-9_-]{1,128}:[A-Za-z0-9_-]{1,128}$/.test(namespace)) {
    throw new Error("A valid organisation:branch:device namespace is required.");
  }
  const directory = resolve(dataDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const journalPath = join(directory, "operations.jsonl");
  const records = new Map();
  try {
    const existing = await readFile(journalPath, "utf8");
    for (const line of existing.split("\n")) {
      if (!line) continue;
      const record = JSON.parse(line);
      if (record.namespace !== namespace || typeof record.id !== "string" || typeof record.digest !== "string") {
        throw new Error("The branch journal contains an invalid or foreign record; refusing to start.");
      }
      const previous = records.get(record.id);
      if (previous && previous.digest !== record.digest) throw new Error("The branch journal contains an idempotency conflict.");
      records.set(record.id, record);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  let appendChain = Promise.resolve();
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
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
    if (!sameSecret(supplied, token)) {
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
      if (!validOperation(operation, namespace, idempotencyKey)) {
        response.writeHead(422, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "Operation does not match this branch device." }));
        return;
      }
      const operationDigest = digest(operation);
      const existing = records.get(operation.id);
      if (existing && existing.digest !== operationDigest) {
        response.writeHead(409, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "Idempotency key was already used for different content." }));
        return;
      }
      if (!existing) {
        const record = { id: operation.id, namespace, kind: operation.kind, createdAt: operation.createdAt, digest: operationDigest, operation };
        const line = JSON.stringify(record) + "\n";
        appendChain = appendChain.then(async () => {
          const file = await open(journalPath, "a", 0o600);
          try {
            await file.writeFile(line, "utf8");
            await file.sync();
          } finally {
            await file.close();
          }
          records.set(operation.id, record);
        });
        await appendChain;
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ operationId: operation.id, accepted: true }));
    } catch (error) {
      response.writeHead(error?.statusCode ?? 500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: error?.statusCode ? error.message : "Unable to durably store operation." }));
    }
  });
  return { server, journalPath, close: () => new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose())) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.BARKALMO_LAN_TOKEN;
  const namespace = process.env.BARKALMO_OFFLINE_NAMESPACE;
  const dataDir = process.env.BARKALMO_OFFLINE_DATA_DIR ?? "./barkalmo-offline-data";
  const host = process.env.BARKALMO_LAN_HOST ?? "0.0.0.0";
  const port = Number(process.env.BARKALMO_LAN_PORT ?? "8787");
  const instance = await createBranchServer({ token, namespace, dataDir });
  instance.server.listen(port, host, () => process.stdout.write(`Barkalmo branch inbox listening on ${host}:${port}\n`));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, async () => {
      await instance.close();
      process.exit(0);
    });
  }
}
