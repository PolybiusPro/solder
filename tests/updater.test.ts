import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { type Files, stage, swap, waiting, writeFiles } from "../src/desktop/files.ts";
import { copyAsRoot, createUpdater, newer, serveUpdates, swapOnQuit, type UpdaterMachine } from "../src/desktop/updater.ts";

const SOURCE = "https://releases.test/latest";
const NEW: Files = { "main.mjs": "new main", "preload.cjs": "new preload", "solder.mjs": "new patcher" };
const sha = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

interface Release {
    tag: string;
    files: Files;
    digests?: Partial<Record<string, string | null>>;
}

interface Given {
    version?: string;
    clone?: boolean;
    release?: Release;
    answer?: () => Response | Promise<Response>;
    /** What root's copy of the patcher holds. */
    patcher?: string;
    code?: number;
}

function setup({ version = "1.1.0", clone = false, release, answer, patcher, code = 0 }: Given = {}) {
    const home = mkdtempSync(join(tmpdir(), "solder-updater-"));
    const rootCopy = join(mkdtempSync(join(tmpdir(), "solder-root-")), "solder.mjs");
    if (patcher !== undefined) writeFileSync(rootCopy, patcher);
    const asked: string[] = [];
    const copies: [string, string][] = [];
    let online = true;
    const machine: UpdaterMachine = {
        home,
        version,
        clone,
        patcher: rootCopy,
        async fetch(url) {
            asked.push(url);
            if (!online) throw new Error("offline");
            if (answer) return answer();
            if (!release) return new Response("", { status: 404 });
            if (url !== SOURCE) return new Response(release.files[url.slice(url.lastIndexOf("/") + 1)]);
            return Response.json({
                tag_name: release.tag,
                assets: Object.entries(release.files).map(([name, text]) => ({
                    name,
                    digest: release.digests && name in release.digests ? release.digests[name] : sha(text),
                    browser_download_url: `https://releases.test/${release.tag}/${name}`,
                })),
            });
        },
        async copyAsRoot(from, to) {
            copies.push([from, to]);
            await new Promise(resolve => setImmediate(resolve));
            return code;
        },
    };
    return { machine, updater: createUpdater(machine, SOURCE), home, rootCopy, asked, copies, goOffline: () => (online = false) };
}

test("only a higher version is newer", () => {
    for (const [a, b, expected] of [
        ["v1.2.0", "1.1.0", true],
        ["1.10.0", "1.9.9", true],
        ["2.0.0", "1.9.9", true],
        ["1.1.0", "1.1.0", false],
        ["1.0.9", "1.1.0", false],
        ["0.9.0", "1.1.0", false],
        ["nightly", "1.1.0", false],
        ["2.0.0-beta", "1.1.0", false],
    ] as const) {
        assert.equal(newer(a, b), expected, `${a} > ${b}`);
    }
});

test("a newer release is downloaded and waits", async () => {
    const { updater, home } = setup({ release: { tag: "v1.2.0", files: NEW } });
    const state = await updater.check();
    assert.deepEqual([state.version, state.ready, state.error, waiting(home)], ["1.1.0", "1.2.0", undefined, "1.2.0"]);
});

test("the same or an older release downloads nothing", async () => {
    for (const tag of ["v1.1.0", "v1.0.0"]) {
        const { updater, asked } = setup({ release: { tag, files: NEW } });
        const state = await updater.check();
        assert.deepEqual([state.ready, state.error], [undefined, undefined]);
        assert.deepEqual(asked, [SOURCE]);
    }
});

test("an update that already waits is not downloaded again", async () => {
    const { updater, asked } = setup({ release: { tag: "v1.2.0", files: NEW } });
    await updater.check();
    const before = asked.length;
    assert.equal((await updater.check()).ready, "1.2.0");
    assert.equal(asked.length, before + 1);
});

test("a file that fails its checksum, is missing or has none leaves nothing waiting", async () => {
    const { "solder.mjs": _, ...two } = NEW;
    for (const release of [
        { tag: "v1.2.0", files: NEW, digests: { "preload.cjs": sha("other") } },
        { tag: "v1.2.0", files: two },
        { tag: "v1.2.0", files: NEW, digests: { "main.mjs": null } },
    ]) {
        const { updater, home } = setup({ release });
        assert.ok((await updater.check()).error);
        assert.equal(waiting(home), undefined);
    }
});

test("a page that is not GitHub's, an error status and being offline are failed checks", async () => {
    for (const answer of [
        () => new Response("<html>Log in</html>"),
        () => Response.json({ message: "rate limit" }, { status: 403 }),
        () => Response.json(null),
        () => Response.json({}),
        () => Promise.reject(new Error("offline")),
    ]) {
        const { updater, home } = setup({ answer });
        assert.ok((await updater.check()).error, String(answer));
        assert.equal(waiting(home), undefined);
    }
});

test("a failed check leaves a waiting update on offer, and is not remembered", async () => {
    const { updater, goOffline } = setup({ release: { tag: "v1.2.0", files: NEW } });
    await updater.check();
    goOffline();
    const state = await updater.check();
    assert.deepEqual([state.ready, state.error], ["1.2.0", "offline"]);
    assert.equal(updater.state().error, undefined);
});

test("checks at the same time are one", async () => {
    const { updater, asked } = setup({ release: { tag: "v1.1.0", files: NEW } });
    await Promise.all([updater.check(), updater.check()]);
    assert.equal(asked.length, 1);
    await updater.check();
    assert.equal(asked.length, 2, "but a later one is its own");
});

test("a clone never asks", async () => {
    const { updater, home, asked } = setup({ clone: true, patcher: "old", release: { tag: "v1.2.0", files: NEW } });
    writeFiles(home, NEW);
    const state = await updater.check();
    assert.deepEqual([state.clone, state.ready, state.patcher, asked.length], [true, undefined, false, 0]);
});

test("a waiting version that is no longer newer is not offered", () => {
    const { updater, home } = setup({ version: "1.2.0" });
    stage(home, "1.2.0", NEW);
    assert.equal(updater.state().ready, undefined);
});

test("root's patcher is stale when it differs from the waiting one, or else from Solder's own", () => {
    const { updater, home, rootCopy } = setup({ patcher: "old" });
    writeFiles(home, { "solder.mjs": "old" });
    assert.equal(updater.state().patcher, false);
    stage(home, "1.2.0", NEW);
    assert.equal(updater.state().patcher, true);
    swap(home);
    assert.equal(updater.state().patcher, true, "still after a restart without it");
    writeFileSync(rootCopy, NEW["solder.mjs"]!);
    assert.equal(updater.state().patcher, false);
});

test("without root's copy, on Windows, or without one to compare, there is no patcher to update", () => {
    const missing = setup();
    writeFiles(missing.home, NEW);
    assert.equal(missing.updater.state().patcher, false);

    const windows = setup({ patcher: "old" });
    writeFiles(windows.home, NEW);
    assert.equal(createUpdater({ ...windows.machine, patcher: undefined }).state().patcher, false);

    assert.equal(setup({ patcher: "old" }).updater.state().patcher, false);
});

test("the patcher is copied as root, once at a time, and the answer says how it went", async () => {
    for (const [code, expected] of [[0, "done"], [126, "dismissed"], [127, "unavailable"], [1, "unavailable"]] as const) {
        const { updater, home, rootCopy, copies } = setup({ patcher: "old", code });
        stage(home, "1.2.0", NEW);
        assert.deepEqual(await Promise.all([updater.updatePatcher(), updater.updatePatcher()]), [expected, expected]);
        assert.deepEqual(copies, [[join(home, "update", "solder.mjs"), rootCopy]]);
    }
});

test("a system without pkexec cannot update the patcher, and one that is current needs no password", async () => {
    const { machine, home, updater, rootCopy, copies } = setup({ patcher: "old" });
    writeFiles(home, NEW);
    const without = createUpdater({ ...machine, copyAsRoot: () => Promise.reject(new Error("ENOENT")) });
    assert.equal(await without.updatePatcher(), "unavailable");
    writeFileSync(rootCopy, NEW["solder.mjs"]!);
    assert.equal(await updater.updatePatcher(), "done");
    assert.equal(copies.length, 0);
});

test("the page is answered at /solder/update, and only a POST does anything", async () => {
    const { updater, home, asked, copies } = setup({ patcher: "old", release: { tag: "v1.2.0", files: NEW } });
    const handler = serveUpdates(() => new Response("Fluxer's"), updater);
    const ask = async (path: string, method = "GET") => handler(new Request(`https://app.test${path}`, { method }));

    assert.equal(await (await ask("/solder/games")).text(), "Fluxer's");
    const state = await ask("/solder/update");
    assert.deepEqual(await state.json(), { version: "1.1.0", clone: false, patcher: false });
    assert.equal(state.headers.get("cache-control"), "no-store");
    for (const path of ["/solder/update/check", "/solder/update/patcher"]) assert.equal((await ask(path)).status, 405);
    assert.deepEqual([asked.length, copies.length, waiting(home)], [0, 0, undefined]);

    assert.equal((await (await ask("/solder/update/check", "POST")).json()).ready, "1.2.0");
    assert.deepEqual(await (await ask("/solder/update/patcher", "POST")).json(), { result: "done" });
    assert.equal(copies.length, 1);
});

test("the update goes in as Fluxer quits, however it does, but not when a second Fluxer gives way to the first", () => {
    for (const [first, event, expected] of [
        [true, "quit", undefined],
        [true, "exit", undefined],
        [false, "quit", "1.2.0"],
        [false, "exit", "1.2.0"],
    ] as const) {
        const { home } = setup();
        stage(home, "1.2.0", NEW);
        const app = Object.assign(new EventEmitter(), { hasSingleInstanceLock: () => first });
        const process = new EventEmitter();
        swapOnQuit(home, app, process);
        (event === "quit" ? app : process).emit(event);
        assert.equal(waiting(home), expected, `${event} of the ${first ? "first" : "second"}`);
    }
});

test("root's copy is made by pkexec, which must never ask in a terminal", { skip: process.platform === "win32" }, async () => {
    const folder = mkdtempSync(join(tmpdir(), "solder-pkexec-"));
    const fake = join(folder, "pkexec");
    writeFileSync(fake, `#!/bin/sh\necho "$@" > ${folder}/args\nexit 126\n`);
    chmodSync(fake, 0o755);
    assert.equal(await copyAsRoot("/a/solder.mjs", "/b/solder.mjs", fake), 126);
    assert.equal(readFileSync(join(folder, "args"), "utf8").trim(), "--disable-internal-agent install -m 644 /a/solder.mjs /b/solder.mjs");
    await assert.rejects(copyAsRoot("/a", "/b", join(folder, "missing")));
});

test("a damaged waiting patcher is never copied as root", async () => {
    const { updater, home, copies } = setup({ patcher: "old" });
    writeFiles(home, { "solder.mjs": "old" });
    stage(home, "1.2.0", NEW);
    writeFileSync(join(home, "update", "solder.mjs"), "");
    assert.equal(updater.state().patcher, false);
    await updater.updatePatcher();
    assert.deepEqual(copies, []);
});
