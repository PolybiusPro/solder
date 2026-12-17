import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModuleMap, resolveModule } from "../src/core/moduleMap.ts";

const map = {
    build: { version: "1.2.3" },
    modules: {
        "a.ts": { id: 7, exportMap: { getThing: "Wh" } },
        "b.ts": { concatenatedInto: 9, exportMap: { inner: "x" } },
        "c.ts": {},
    },
};

test("resolves a module to its id and export map", () => {
    assert.deepEqual(resolveModule(map, "a.ts"), { id: "7", exportMap: { getThing: "Wh" } });
});

test("resolves a concatenated module to its container without exports", () => {
    assert.deepEqual(resolveModule(map, "b.ts"), { id: "9" });
});

test("returns null for unknown or id-less modules", () => {
    assert.equal(resolveModule(map, "nope.ts"), null);
    assert.equal(resolveModule(map, "c.ts"), null);
});

const server = (version: string) => (url: string) =>
    JSON.stringify(url === "/module-map.json" ? map : { version });

test("loads the map when it matches the running build", () => {
    assert.equal(loadModuleMap(server("1.2.3")).build.version, "1.2.3");
});

test("refuses a map from a different build", () => {
    assert.throws(() => loadModuleMap(server("9.9.9")), /version/);
});
