import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { removeFiles, stage, swap, waiting, writeFiles } from "../src/desktop/files.ts";

const files = (text: string) => ({ "main.mjs": `${text} main`, "preload.cjs": `${text} preload`, "solder.mjs": `${text} patcher` });
const OLD = files("old");
const NEW = files("new");

const home = () => mkdtempSync(join(tmpdir(), "solder-files-"));

test("an update waits beside the files in use until it is swapped in", () => {
    const dir = home();
    writeFiles(dir, OLD);
    stage(dir, "1.2.0", NEW);
    assert.equal(waiting(dir), "1.2.0");
    assert.equal(readFileSync(join(dir, "main.mjs"), "utf8"), OLD["main.mjs"]);
    swap(dir);
    assert.equal(waiting(dir), undefined);
    for (const [name, text] of Object.entries(NEW)) assert.equal(readFileSync(join(dir, name), "utf8"), text);
    assert.deepEqual(readdirSync(dir).sort(), ["main.mjs", "preload.cjs", "solder.mjs"]);
});

test("a later update replaces the one that waits", () => {
    const dir = home();
    stage(dir, "1.2.0", OLD);
    stage(dir, "1.3.0", NEW);
    assert.equal(waiting(dir), "1.3.0");
    swap(dir);
    assert.equal(readFileSync(join(dir, "main.mjs"), "utf8"), NEW["main.mjs"]);
});

test("an update that was cut off is never swapped in", () => {
    const dir = home();
    writeFiles(dir, OLD);
    mkdirSync(join(dir, "update.new"));
    writeFileSync(join(dir, "update.new", "main.mjs"), "half");
    assert.equal(waiting(dir), undefined);
    swap(dir);
    assert.equal(readFileSync(join(dir, "main.mjs"), "utf8"), OLD["main.mjs"]);
});

test("a swap that was cut off is finished by the next", () => {
    const dir = home();
    writeFiles(dir, OLD);
    stage(dir, "1.2.0", NEW);
    renameSync(join(dir, "update", "solder.mjs"), join(dir, "solder.mjs"));
    swap(dir);
    assert.equal(readFileSync(join(dir, "main.mjs"), "utf8"), NEW["main.mjs"]);
    assert.equal(waiting(dir), undefined);
});

test("installing and removing throw a waiting update away", () => {
    const dir = home();
    stage(dir, "1.2.0", OLD);
    writeFiles(dir, NEW);
    assert.equal(waiting(dir), undefined);
    stage(dir, "1.2.0", OLD);
    removeFiles(dir, NEW);
    assert.equal(existsSync(dir), false);
});

test("an update that cannot be written leaves the one that waits", () => {
    const dir = home();
    stage(dir, "1.2.0", OLD);
    assert.throws(() => stage(dir, "1.3.0", { "no such folder/main.mjs": "x" }));
    assert.equal(waiting(dir), "1.2.0");
});

test("a waiting update that was damaged, as by a power cut, is not used", () => {
    for (const name of ["main.mjs", "solder.mjs", "version"]) {
        const dir = home();
        writeFiles(dir, OLD);
        stage(dir, "1.2.0", NEW);
        writeFileSync(join(dir, "update", name), "");
        assert.equal(waiting(dir), undefined, name);
        swap(dir);
        for (const [file, text] of Object.entries(OLD)) assert.equal(readFileSync(join(dir, file), "utf8"), text);
        stage(dir, "1.2.0", NEW);
        assert.equal(waiting(dir), "1.2.0", "and can be downloaded again");
    }
});
