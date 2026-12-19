import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { writeAsar } from "../src/desktop/asar.ts";
import { status } from "../src/desktop/install.ts";
import { type Machine, setup } from "../src/desktop/setup.ts";

const FILES = { "main.mjs": "// main", "preload.cjs": "// preload", "solder.mjs": "// patcher" };

function machine(answers: (string | undefined)[] = []) {
    const root = mkdtempSync(join(tmpdir(), "solder-setup-"));
    const dir = join(root, "fluxer");
    const home = join(root, "solder");
    mkdirSync(join(dir, "resources", "app.asar.unpacked"), { recursive: true });
    writeFileSync(join(dir, "resources", "app.asar"), writeAsar({ "package.json": '{"main":"main.js"}', "main.js": "" }));
    const said: string[] = [];
    const did: string[] = [];
    /** What is running at each look, the last one repeating. */
    const state = { looks: [[]] as { pid: number; updater: boolean }[][] };
    const fake: Machine = {
        dir,
        home,
        files: FILES,
        processes: () => (state.looks.length > 1 ? state.looks.shift()! : state.looks[0]!),
        stop: (pids, force) => void did.push(`${force ? "kill" : "close"} ${pids.join()}`),
        start: () => void did.push("start"),
        wait: async () => {},
        ask: async () => answers.shift(),
        say: text => void said.push(text),
    };
    return { fake, dir, home, did, state, text: () => said.join("\n") };
}

const open = [{ pid: 7, updater: false }];
const updating = [{ pid: 9, updater: true }];

test("pressing Enter installs, with Solder's files in their own folder", async () => {
    const { fake, dir, home, did } = machine([""]);
    assert.equal(await setup(fake), true);
    assert.equal(status(dir), "patched");
    assert.deepEqual(readdirSync(home).sort(), Object.keys(FILES).sort());
    assert.match(readFileSync(join(dir, "resources", "app.asar"), "latin1"), /solder\/main\.mjs/);
    assert.deepEqual(did, [], "Fluxer was not open, so it stays closed");
});

test("closing the window instead of answering changes nothing", async () => {
    const { fake, dir, home } = machine([undefined]);
    assert.equal(await setup(fake), false);
    assert.equal(status(dir), "stock");
    assert.equal(existsSync(home), false);
});

test("an open Fluxer is closed first and opened again after", async () => {
    const { fake, dir, did, state } = machine([""]);
    state.looks = [open, open, []];
    assert.equal(await setup(fake), true);
    assert.deepEqual(did, ["close 7", "start"]);
    assert.equal(status(dir), "patched");
});

test("a Fluxer that will not close is ended", async () => {
    const { fake, did, state } = machine([""]);
    state.looks = [...Array(30).fill(open), []];
    fake.stop = (pids, force) => {
        did.push(`${force ? "kill" : "close"} ${pids.join()}`);
        if (force) state.looks = [[]];
    };
    assert.equal(await setup(fake), true);
    assert.deepEqual(did, ["close 7", "kill 7", "start"]);
});

test("an update that Fluxer starts on closing is waited for, never ended", async () => {
    const { fake, dir, did, state, text } = machine([""]);
    state.looks = [open, ...Array(40).fill(updating), []];
    assert.equal(await setup(fake), true);
    assert.deepEqual(did, ["close 7", "start"]);
    assert.equal(text().match(/updating itself/g)?.length, 1, "said once, as it takes a while");
    assert.equal(status(dir), "patched");
});

test("an update that never ends stops the installer before it changes anything", async () => {
    const { fake, dir, state } = machine([""]);
    state.looks = [updating];
    await assert.rejects(setup(fake), /updating/);
    assert.equal(status(dir), "stock");
});

test("an installed Solder is updated with Enter and removed on request", async () => {
    const { fake, dir, home } = machine(["", "", "Remove"]);
    await setup(fake);
    writeFileSync(join(home, "main.mjs"), "// old");
    await setup(fake);
    assert.equal(readFileSync(join(home, "main.mjs"), "utf8"), "// main");
    assert.equal(await setup(fake), true);
    assert.equal(status(dir), "stock");
    assert.equal(existsSync(home), false);
});

test("an answer that is neither Enter nor remove changes nothing", async () => {
    const { fake, dir } = machine(["", "remvoe"]);
    await setup(fake);
    assert.equal(await setup(fake), false);
    assert.equal(status(dir), "patched");
});

test("removing keeps files that are not Solder's", async () => {
    const { fake, home } = machine(["", "remove"]);
    await setup(fake);
    writeFileSync(join(home, "mine.txt"), "");
    await setup(fake);
    assert.deepEqual(readdirSync(home), ["mine.txt"]);
});

test("a command is carried out without asking", async () => {
    const { fake, dir, text } = machine();
    assert.equal(await setup(fake, "install"), true);
    assert.equal(await setup(fake, "status"), true);
    assert.match(text(), /patched/);
    assert.equal(await setup(fake, "uninstall"), true);
    assert.equal(status(dir), "stock");
    await assert.rejects(setup(fake, "dance"), /usage/);
});

test("without Fluxer it says so", async () => {
    const { fake } = machine([""]);
    fake.dir = join(fake.dir, "nowhere");
    await assert.rejects(setup(fake), /Fluxer was not found/);
});

test("files are in place before Fluxer is made to load them", async () => {
    const { fake, dir, home } = machine([""]);
    writeFileSync(home, "a file where the folder should go");
    await assert.rejects(setup(fake));
    assert.equal(status(dir), "stock");
});
