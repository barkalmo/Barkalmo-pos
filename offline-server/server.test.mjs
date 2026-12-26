import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createBranchServer } from "./server.mjs";

const branchScope = "org_demo:branch_main";
const deviceTokens = {
  pos_01: "test-only-branch-token-for-pos-01-long-enough",
  pos_02: "test-only-branch-token-for-pos-02-long-enough",
};
const dataKey = randomBytes(32);
const allowedOrigin = "https://barkalmo-cloud-pos.onrender.com";
const operation = (id = "operation_000001", deviceId = "pos_01") => ({
  id, namespace: `${branchScope}:${deviceId}`, kind: "SALE_DRAFT", createdAt: new Date().toISOString(),
  payload: { lines: [{ productId: "p1", quantity: 1 }], total: 10 },
});

async function withServer(run) {
  const dataDir = await mkdtemp(join(tmpdir(), "barkalmo-lan-"));
  const instance = await createBranchServer({ branchScope, deviceTokens, dataDir, dataKey, allowedOrigin });
  await new Promise(resolve => instance.server.listen(0, "127.0.0.1", resolve));
  const address = instance.server.address();
  try { await run(`http://127.0.0.1:${address.port}`, dataDir, instance); }
  finally { await instance.close(); await rm(dataDir, { recursive: true, force: true }); }
}
const send = (base, body, auth = deviceTokens.pos_01) => fetch(base + "/v1/sync", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}`, "Idempotency-Key": body.id },
  body: JSON.stringify(body),
});

test("branch inbox requires a valid device-specific pairing token", async () => {
  await withServer(async base => {
    assert.equal((await send(base, operation(), "wrong-token")).status, 401);
  });
});
test("branch inbox accepts multiple paired devices in the same branch", async () => {
  await withServer(async base => {
    assert.equal((await send(base, operation("operation_pos01_001", "pos_01"), deviceTokens.pos_01)).status, 200);
    assert.equal((await send(base, operation("operation_pos02_001", "pos_02"), deviceTokens.pos_02)).status, 200);
  });
});
test("branch inbox durably accepts matching operations and safely retries duplicates", async () => {
  await withServer(async (base, dataDir) => {
    const sameOperation = operation();
    assert.equal((await send(base, sameOperation)).status, 200);
    assert.equal((await send(base, sameOperation)).status, 200);
    const journal = await readFile(join(dataDir, "operations.jsonl"), "utf8");
    assert.equal(journal.trim().split("\n").length, 1);
    assert.equal(journal.includes('"payload"'), false, "journal must not store plaintext payload");
  });
});
test("branch inbox rejects cross-branch operations and conflicting retries", async () => {
  await withServer(async base => {
    assert.equal((await send(base, { ...operation(), namespace: "other:branch:pos_01" })).status, 422);
    await send(base, operation());
    assert.equal((await send(base, { ...operation(), payload: { different: true } })).status, 409);
  });
});
test("branch inbox serializes concurrent idempotency-key races", async () => {
  await withServer(async base => {
    const first = operation("operation_race_0001");
    const conflicting = { ...first, payload: { changed: true } };
    const responses = await Promise.all([send(base, first), send(base, conflicting)]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  });
});
test("branch inbox restricts browser origins", async () => {
  await withServer(async base => {
    const response = await fetch(base + "/v1/sync", { method: "OPTIONS", headers: { Origin: "https://attacker.example", "Access-Control-Request-Method": "POST" } });
    assert.equal(response.status, 403);
  });
});
test("branch inbox uploads to cloud and persists cloud acknowledgements", async () => {
  await withServer(async (base, dataDir, instance) => {
    const pending = operation("operation_cloud_0001");
    assert.equal((await send(base, pending)).status, 200);
    let called = 0;
    const result = await instance.syncCloudOnce(async (url, init) => {
      called += 1;
      assert.equal(new URL(String(url)).pathname, "/api/offline/sync");
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + deviceTokens.pos_01);
      const body = JSON.parse(String(init.body));
      assert.equal(body.operations[0].id, pending.id);
      return new Response(JSON.stringify({ accepted: [pending.id], conflicts: [] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });
    assert.deepEqual(result, { acknowledged: 1, pending: 0 });
    assert.equal(called, 1);
    const ackJournal = await readFile(join(dataDir, "cloud-acks.jsonl"), "utf8");
    assert.equal(ackJournal.trim().split("\n").length, 1);
  });
});
test("branch inbox reloads its durable journal after a server restart", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "barkalmo-restart-"));
  let instance = await createBranchServer({ branchScope, deviceTokens, dataDir, dataKey, allowedOrigin });
  await new Promise(resolve => instance.server.listen(0, "127.0.0.1", resolve));
  const firstAddress = instance.server.address();
  const restartOperation = operation("operation_restart_01");
  const firstResponse = await send(`http://127.0.0.1:${firstAddress.port}`, restartOperation);
  assert.equal(firstResponse.status, 200);
  await instance.close();
  instance = await createBranchServer({ branchScope, deviceTokens, dataDir, dataKey, allowedOrigin });
  await new Promise(resolve => instance.server.listen(0, "127.0.0.1", resolve));
  const secondAddress = instance.server.address();
  try {
    const retry = await send(`http://127.0.0.1:${secondAddress.port}`, restartOperation);
    assert.equal(retry.status, 200);
    assert.equal((await readFile(join(dataDir, "operations.jsonl"), "utf8")).trim().split("\n").length, 1);
  } finally {
    await instance.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
test("branch inbox refuses unsafe configuration", async () => {
  await assert.rejects(createBranchServer({ branchScope, deviceTokens: {}, dataDir: tmpdir(), dataKey, allowedOrigin }));
  await assert.rejects(createBranchServer({ branchScope: "org:branch:device", deviceTokens, dataDir: tmpdir(), dataKey, allowedOrigin }));
  await assert.rejects(createBranchServer({ branchScope, deviceTokens, dataDir: tmpdir(), dataKey: Buffer.alloc(4), allowedOrigin }));
});
