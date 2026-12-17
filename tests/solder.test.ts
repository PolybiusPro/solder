import assert from "node:assert/strict";
import { test } from "node:test";
import { loadEnabled, saveEnabled } from "../src/core/settings.ts";
import { createSolder } from "../src/core/solder.ts";
import type { Plugin } from "../src/core/types.ts";
import { createRuntime } from "./fakeRuntime.ts";

const map = {
    build: { version: "1" },
    modules: {
        "a.ts": { id: 1, exportMap: { greet: "Wh", count: "Xy" } },
        "b.ts": { concatenatedInto: 1 },
    },
};

const moduleA = (_module: any, exports: any, require: any) => {
    require.d(exports, { Wh: () => greet }, { Xy: 1 });
    const greet = () => "hello";
};

function memory(initial: string | null = null) {
    let value = initial;
    return { getItem: () => value, setItem: (_key: string, next: string) => void (value = next) };
}

const plugin = (extra: Partial<Plugin>): Plugin => ({ name: "p", description: "", enabledByDefault: true, ...extra });

function load(plugins: Plugin[], options: { storage?: ReturnType<typeof memory>; map?: typeof map | null } = {}) {
    const warnings: string[] = [];
    const solder = createSolder({
        map: options.map === undefined ? map : options.map,
        plugins,
        storage: options.storage ?? memory(),
        warn: message => warnings.push(message),
    });
    const runtime = createRuntime();
    runtime.modules[1] = solder.wrapFactory("1", moduleA);
    return { solder, runtime, warnings };
}

const greetPatch = { module: "a.ts", find: '"hello"', replace: '"patched"' };

test("patches a module's source", () => {
    const { solder, runtime } = load([plugin({ patches: [greetPatch] })]);
    assert.equal(runtime.require("1").Wh(), "patched");
    assert.deepEqual(solder.unmatched(), []);
});

test("a disabled plugin changes nothing", () => {
    const { runtime } = load([plugin({ enabledByDefault: false, patches: [greetPatch] })]);
    assert.equal(runtime.require("1").Wh(), "hello");
});

test("overrides getter and value exports, wrapping once", () => {
    let wraps = 0;
    const { runtime } = load([
        plugin({
            overrides: [
                { module: "a.ts", exportName: "greet", wrap: original => (wraps++, () => original() + "!") },
                { module: "a.ts", exportName: "count", wrap: original => original + 1 },
            ],
        }),
    ]);
    const exports = runtime.require("1");
    assert.equal(exports.Wh(), "hello!");
    assert.equal(exports.Wh(), "hello!");
    assert.equal(exports.Xy, 2);
    assert.equal(wraps, 1);
});

test("a throwing wrap yields the original and is recorded", () => {
    const boom = () => {
        throw new Error("boom");
    };
    const { solder, runtime, warnings } = load([
        plugin({ overrides: [{ module: "a.ts", exportName: "greet", wrap: boom }] }),
    ]);
    assert.equal(runtime.require("1").Wh(), "hello");
    assert.match(solder.errors[0], /p.*boom/);
    assert.equal(warnings.length, 1);
});

test("a patch with bad syntax leaves the original factory", () => {
    const { solder, runtime } = load([plugin({ patches: [{ module: "a.ts", find: '"hello"', replace: '"' }] })]);
    assert.equal(runtime.require("1").Wh(), "hello");
    assert.equal(solder.errors.length, 1);
});

test("a patch that throws when run falls back to the original", () => {
    const { solder, runtime } = load([
        plugin({ patches: [{ module: "a.ts", find: "require.d(", replace: "null.d(" }] }),
    ]);
    assert.equal(runtime.require("1").Wh(), "hello");
    assert.equal(solder.errors.length, 1);
});

test("reports patches and overrides that match nothing", () => {
    const { solder, runtime } = load([
        plugin({
            patches: [{ module: "a.ts", find: "not there", replace: "" }],
            overrides: [
                { module: "a.ts", exportName: "missing", wrap: x => x },
                { module: "gone.ts", exportName: "x", wrap: x => x },
            ],
        }),
    ]);
    // Source patches are checked when the factory registers, overrides when it runs.
    assert.deepEqual(solder.unmatched().sort(), ["p: a.ts", "p: gone.ts"]);
    runtime.require("1");
    assert.deepEqual(solder.unmatched().sort(), ["p: a.ts", "p: a.ts (missing)", "p: gone.ts"]);
});

test("find returns exports only after the module has run", () => {
    const { solder, runtime } = load([]);
    assert.equal(solder.find("a.ts", "greet"), undefined);
    runtime.require("1");
    assert.equal(solder.find("a.ts", "greet")(), "hello");
    assert.equal(solder.find("a.ts").Xy, 1);
});

test("without a module map nothing is changed", () => {
    const { solder, runtime } = load([plugin({ patches: [greetPatch] })], { map: null });
    assert.equal(runtime.require("1").Wh(), "hello");
    assert.equal(solder.find("a.ts"), undefined);
});

test("one plugin throwing in start or stop does not stop the others", () => {
    const calls: string[] = [];
    const boom = () => {
        throw new Error("boom");
    };
    const { solder } = load([
        plugin({ name: "bad", start: boom, stop: boom }),
        plugin({ name: "good", start: () => calls.push("start"), stop: () => calls.push("stop") }),
    ]);
    solder.startPlugins();
    solder.setEnabled("bad", false);
    solder.setEnabled("good", false);
    assert.deepEqual(calls, ["start", "stop"]);
    assert.equal(solder.errors.length, 2);
});

test("toggles persist, and required plugins cannot be turned off", () => {
    const storage = memory();
    const plugins = [plugin({ name: "core", required: true }), plugin({ name: "extra", enabledByDefault: false })];
    const { solder } = load(plugins, { storage });
    solder.setEnabled("core", false);
    solder.setEnabled("extra", true);
    const again = load(plugins, { storage }).solder;
    assert.equal(again.isEnabled("core"), true);
    assert.equal(again.isEnabled("extra"), true);
});

test("corrupt or odd saved settings give the defaults", () => {
    const plugins = [plugin({ name: "on" }), plugin({ name: "off", enabledByDefault: false })];
    for (const saved of ["{nope", "null", "[1]", '"x"', '{"off":"yes"}']) {
        assert.deepEqual([...loadEnabled(memory(saved), plugins)], ["on"], saved);
    }
});

test("storage that throws does not break loading or saving", () => {
    const broken = {
        getItem(): string {
            throw new Error("denied");
        },
        setItem() {
            throw new Error("denied");
        },
    };
    assert.deepEqual([...loadEnabled(broken, [plugin({})])], ["p"]);
    saveEnabled(broken, [plugin({})], new Set());
});
