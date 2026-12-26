import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createBranchServer } from "./server.mjs";

const namespace = "org_demo:branch_main:pos_01";
const token = "test-only-branch-token-that-is-long-enough-123";
const operation = (id = "operation_000001") => ({
  id, namespace, kind: "SALE_DRAFT", createdAt: new Date().toISOString(),
  payload: { lines: [{ productId: "p1", quantity: 1 }], total: 10 },
});

async function withServer(run) {
  const dataDir = await mkdtemp(join(tmpdir(), "barkalmo-lan-"));
  const instance = await createBranchServer({ token, namespace, dataDir });
  await new Promise(resolve => instance.server.listen(0, "127.0.0.1", resolve));
  const address = instance.server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`, dataDir);
  } finally {
    await instance.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("branch inbox requires bearer pairing token", async () => {
  await withServer(async base => {
    const response = await fetch(base + "/v1/sync", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": operation().id }, body: JSON.stringify(operation()) });
    assert.equal(response.status, 401);
  });
});

test("branch inbox durably accepts matching operations and safely retries duplicates", async () => {
  await withServer(async (base, dataDir) => {
    const send = () => fetch(base + "/v1/sync", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": operation().id }, body: JSON.stringify(operation()) });
    const first = await send();
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { operationId: operation().id, accepted: true });
    const retry = await send();
    assert.equal(retry.status, 200);
    const journal = await readFile(join(dataDir, "operations.jsonl"), "utf8");
    assert.equal(journal.trim().split("\n").length, 1);
  });
});

test("branch inbox rejects cross-branch operations and conflicting retries", async () => {
  await withServer(async base => {
    const send = async body => fetch(base + "/v1/sync", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": body.id }, body: JSON.stringify(body) });
    assert.equal((await send({ ...operation(), namespace: "other:branch:device" })).status, 422);
    await send(operation());
    assert.equal((await send({ ...operation(), payload: { different: true } })).status, 409);
  });
});

test("branch inbox refuses unsafe configuration", async () => {
  await assert.rejects(createBranchServer({ token: "short", namespace, dataDir: tmpdir() }));
  await assert.rejects(createBranchServer({ token, namespace: "org:branch", dataDir: tmpdir() }));
});
