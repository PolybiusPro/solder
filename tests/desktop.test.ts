import assert from "node:assert/strict";
import { test } from "node:test";

import { allowEval, relaxHandler } from "../src/desktop/policy.ts";

const POLICY = "default-src 'self'; script-src 'self' 'nonce-abc' blob:; object-src 'none'";

test("only script-src gains unsafe-eval", () => {
    assert.equal(allowEval(POLICY), "default-src 'self'; script-src 'self' 'nonce-abc' blob: 'unsafe-eval'; object-src 'none'");
});

test("allowing eval twice changes nothing more", () => {
    assert.equal(allowEval(allowEval(POLICY)), allowEval(POLICY));
});

test("a response with a policy is relaxed and keeps its status, headers and body", async () => {
    const handler = relaxHandler(() => new Response("page", { status: 203, headers: { "content-security-policy": POLICY, "x-kept": "1" } }));
    const response = await handler(new Request("https://example.invalid/"));
    assert.equal(response.status, 203);
    assert.equal(response.headers.get("x-kept"), "1");
    assert.equal(response.headers.get("content-security-policy"), allowEval(POLICY));
    assert.equal(await response.text(), "page");
});

test("a response without a policy is passed through untouched", async () => {
    const original = new Response("asset");
    assert.equal(await relaxHandler(async () => original)(new Request("https://example.invalid/")), original);
});
