import assert from "node:assert/strict";
import test from "node:test";
import type { NextRequest } from "next/server";

import { getPublicRequestOrigin, isSameRequestOrigin } from "../lib/security/request-origin.ts";

function request(headers: Record<string, string>, nextUrl = "http://internal:10000/path") {
  return {
    headers: new Headers(headers),
    nextUrl: new URL(nextUrl),
  } as unknown as NextRequest;
}

test("accepts the public HTTPS origin forwarded by Render", () => {
  assert.equal(isSameRequestOrigin(request({
    origin: "https://barkalmo-cloud-pos.onrender.com",
    host: "internal:10000",
    "x-forwarded-host": "barkalmo-cloud-pos.onrender.com",
    "x-forwarded-proto": "https",
  })), true);
});

test("accepts the direct request origin when no proxy headers exist", () => {
  assert.equal(isSameRequestOrigin(request({
    origin: "https://pos.example.com",
    host: "pos.example.com",
    "x-forwarded-proto": "https",
  }, "https://pos.example.com/path")), true);
});

test("rejects a cross-site origin even when proxy headers are present", () => {
  assert.equal(isSameRequestOrigin(request({
    origin: "https://attacker.example",
    host: "internal:10000",
    "x-forwarded-host": "barkalmo-cloud-pos.onrender.com",
    "x-forwarded-proto": "https",
  })), false);
});

test("rejects malformed and non-web origins", () => {
  assert.equal(isSameRequestOrigin(request({ origin: "not a URL" })), false);
  assert.equal(isSameRequestOrigin(request({ origin: "javascript:alert(1)" })), false);
});

test("allows requests without an Origin header", () => {
  assert.equal(isSameRequestOrigin(request({})), true);
});


test("builds public invitation URLs from trusted forwarded origin headers", () => {
  assert.equal(getPublicRequestOrigin(request({
    host: "internal:10000",
    "x-forwarded-host": "barkalmo-cloud-pos.onrender.com",
    "x-forwarded-proto": "https",
  })), "https://barkalmo-cloud-pos.onrender.com");
});

test("falls back to the direct request origin without proxy headers", () => {
  assert.equal(getPublicRequestOrigin(request({
    host: "pos.example.com",
  }, "https://pos.example.com/path")), "https://pos.example.com");
});
