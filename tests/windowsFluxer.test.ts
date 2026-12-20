import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";

import { findWindowsFluxer, fluxerFolder } from "../src/desktop/windows.ts";

function fluxer(parts = ["Fluxer.exe", "resources/app.asar"]) {
    const root = mkdtempSync(join(tmpdir(), "solder-windows-"));
    const dir = join(root, "current");
    mkdirSync(join(dir, "resources"), { recursive: true });
    for (const part of parts) writeFileSync(join(dir, part), "");
    return { root, dir };
}

test("Fluxer.exe, its folder and the folder above current all name it", () => {
    const { root, dir } = fluxer();
    for (const path of [dir, root, join(dir, "Fluxer.exe"), dir + sep, `"${join(dir, "Fluxer.exe")}"`, `  "${dir}" `]) {
        assert.equal(fluxerFolder(path), dir, path);
    }
});

test("anything else does not", () => {
    const { dir } = fluxer();
    for (const path of ["", '""', "current", ".", join(dir, "resources"), join(dir, "missing"), join(dir, "resources", "app.asar")]) {
        assert.equal(fluxerFolder(path), undefined, path);
    }
    assert.equal(fluxerFolder(fluxer(["Fluxer.exe"]).dir), undefined, "no archive to patch");
    assert.equal(fluxerFolder(fluxer(["resources/app.asar"]).dir), undefined, "no program");
});

test("the usual folder is taken without asking Windows", async () => {
    const { dir } = fluxer();
    assert.equal(await findWindowsFluxer(dir, () => assert.fail()), dir);
});

test("otherwise the first that Windows knows and that is still there", async () => {
    const [running, installed] = [fluxer(), fluxer()];
    const ask = async () => ["", join(running.root, "gone", "Fluxer.exe"), join(running.dir, "Fluxer.exe"), installed.root, ""].join("\r\n");
    assert.equal(await findWindowsFluxer("/nowhere", ask), running.dir);
});

test("without any it finds nothing", async () => {
    assert.equal(await findWindowsFluxer("/nowhere", async () => ""), undefined);
    assert.equal(await findWindowsFluxer("/nowhere", () => Promise.reject(new Error("no PowerShell"))), undefined);
});
