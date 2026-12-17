import assert from "node:assert/strict";
import { test } from "node:test";
import { installHook } from "../src/core/hook.ts";
import { createRuntime } from "./fakeRuntime.ts";

const factory = (value: number) => (module: any) => {
    module.exports = value;
};

test("wraps factories present at boot and ones added later", () => {
    const seen: string[] = [];
    let required: unknown;
    const uninstall = installHook(
        (id, f) => (seen.push(id), f),
        r => (required = r),
    );
    try {
        const runtime = createRuntime({ 1: factory(1) });
        runtime.boot();
        runtime.modules[2] = factory(2);
        assert.deepEqual(seen, ["1", "2"]);
        assert.equal(required, runtime.require);
        assert.equal(runtime.require("1"), 1);
        assert.equal(runtime.require("2"), 2);
        assert.deepEqual(Object.keys(runtime.modules), ["1", "2"]);
    } finally {
        uninstall();
    }
});

test("serves the replacement factory", () => {
    const uninstall = installHook(
        () => factory(99),
        () => {},
    );
    try {
        const runtime = createRuntime();
        runtime.boot();
        runtime.modules[5] = factory(1);
        assert.equal(runtime.require("5"), 99);
    } finally {
        uninstall();
    }
});

test("ignores functions that are not a module runtime", () => {
    let calls = 0;
    const uninstall = installHook(
        (_id, f) => (calls++, f),
        () => calls++,
    );
    try {
        const other = () => {};
        (other as any).m = { a: factory(1) };
        assert.equal(calls, 0);
        assert.deepEqual(Object.keys((other as any).m), ["a"]);
    } finally {
        uninstall();
    }
});

test("uninstall removes the trap", () => {
    installHook(
        (_id, f) => f,
        () => {},
    )();
    assert.equal(Object.getOwnPropertyDescriptor(Function.prototype, "m"), undefined);
});
