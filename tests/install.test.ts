import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readAsarFile, writeAsar } from "../src/desktop/asar.ts";
import { install, status, uninstall } from "../src/desktop/install.ts";

const PACKAGE = { name: "fluxer", desktopName: "app.fluxer.FluxerDesktop.desktop", version: "1.0.0", type: "module", main: "dist/main/index.js" };

function stock(version = "1.0.0") {
    return writeAsar({ "package.json": JSON.stringify({ ...PACKAGE, version }), "dist/main/index.js": "// app" });
}

function fakeInstall() {
    const dir = mkdtempSync(join(tmpdir(), "solder-install-"));
    mkdirSync(join(dir, "resources", "app.asar.unpacked"), { recursive: true });
    writeFileSync(join(dir, "resources", "app.asar"), stock());
    return dir;
}

const file = (dir: string, name: string) => readFileSync(join(dir, "resources", name));

test("asar files round trip, including nested paths and non-ASCII names", () => {
    const archive = writeAsar({ "a.js": "one \u00e9", "dir/b.js": "two" });
    assert.equal(readAsarFile(archive, "a.js").toString(), "one \u00e9");
    assert.equal(readAsarFile(archive, "dir/b.js").toString(), "two");
    assert.throws(() => readAsarFile(archive, "missing.js"), /missing\.js/);
});

test("install keeps the original and puts a stub in its place", () => {
    const dir = fakeInstall();
    const original = file(dir, "app.asar");
    install(dir, "/opt/solder/main.mjs");

    assert.equal(status(dir), "patched");
    assert.deepEqual(file(dir, "_app.asar"), original);
    // Through the link, as Windows has a junction where Linux has a relative link.
    writeFileSync(join(dir, "resources", "app.asar.unpacked", "addon.node"), "native");
    assert.equal(file(dir, join("_app.asar.unpacked", "addon.node")).toString(), "native");

    const pkg = JSON.parse(readAsarFile(file(dir, "app.asar"), "package.json").toString());
    assert.deepEqual(pkg, { ...PACKAGE, main: "index.js" });
    const stub = readAsarFile(file(dir, "app.asar"), "index.js").toString();
    assert.match(stub, /file:\/\/\/(\w:\/)?opt\/solder\/main\.mjs/);
    assert.match(stub, /_app\.asar/);
    assert.match(stub, /dist\/main\/index\.js/);
});

test("installing twice does not overwrite the saved original with the stub", () => {
    const dir = fakeInstall();
    const original = file(dir, "app.asar");
    install(dir, "/opt/solder/main.mjs");
    install(dir, "/elsewhere/main.mjs");
    assert.deepEqual(file(dir, "_app.asar"), original);
    assert.match(readAsarFile(file(dir, "app.asar"), "index.js").toString(), /elsewhere/);
});

test("after a package update, install saves the new original over the stale one", () => {
    const dir = fakeInstall();
    install(dir, "/opt/solder/main.mjs");
    const updated = stock("2.0.0");
    writeFileSync(join(dir, "resources", "app.asar"), updated);
    assert.equal(status(dir), "stock");
    install(dir, "/opt/solder/main.mjs");
    assert.deepEqual(file(dir, "_app.asar"), updated);
});

test("uninstall restores the original and leaves nothing behind", () => {
    const dir = fakeInstall();
    const original = file(dir, "app.asar");
    install(dir, "/opt/solder/main.mjs");
    uninstall(dir);
    assert.equal(status(dir), "stock");
    assert.deepEqual(file(dir, "app.asar"), original);
    assert.equal(existsSync(join(dir, "resources", "_app.asar")), false);
    assert.equal(existsSync(join(dir, "resources", "_app.asar.unpacked")), false);
    assert.equal(existsSync(join(dir, "resources", "app.asar.unpacked")), true);
});

test("an install that cannot finish leaves Fluxer as it was", () => {
    const dir = fakeInstall();
    const original = file(dir, "app.asar");
    assert.throws(
        () =>
            install(dir, "/opt/solder/main.mjs", (from, to) => {
                if (String(from).endsWith(".solder-new")) throw new Error("locked");
                renameSync(from, to);
            }),
        /locked/,
    );
    assert.equal(status(dir), "stock");
    assert.deepEqual(file(dir, "app.asar"), original);
    assert.deepEqual(readdirSync(join(dir, "resources")).sort(), ["app.asar", "app.asar.unpacked"]);
});

test("uninstall of an updated install drops the stale original and keeps the new one", () => {
    const dir = fakeInstall();
    install(dir, "/opt/solder/main.mjs");
    const updated = stock("2.0.0");
    writeFileSync(join(dir, "resources", "app.asar"), updated);
    uninstall(dir);
    assert.deepEqual(file(dir, "app.asar"), updated);
    assert.equal(existsSync(join(dir, "resources", "_app.asar")), false);
});

test("a folder that is not a Fluxer install is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "solder-install-"));
    assert.throws(() => install(dir, "/opt/solder/main.mjs"), /app\.asar/);
});
