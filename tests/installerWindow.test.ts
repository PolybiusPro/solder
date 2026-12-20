import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { writeAsar } from "../src/desktop/asar.ts";
import { install, status } from "../src/desktop/install.ts";
import { type Click, runWindow, type Tools, type View } from "../src/desktop/installerWindow.ts";
import type { Machine } from "../src/desktop/setup.ts";
import { fluxerFolder } from "../src/desktop/windows.ts";

const root = () => mkdtempSync(join(tmpdir(), "solder-window-"));

function fluxer(patched = false) {
    const dir = join(root(), "current");
    mkdirSync(join(dir, "resources"), { recursive: true });
    writeFileSync(join(dir, "Fluxer.exe"), "");
    writeFileSync(join(dir, "resources", "app.asar"), writeAsar({ "package.json": '{"main":"main.js"}', "main.js": "" }));
    if (patched) install(dir, "/old/main.mjs");
    return dir;
}

interface Given {
    found?: string;
    /** Whether Fluxer is open. */
    open?: boolean;
    more?: Partial<Machine>;
}

/** Runs the window, with one step after another when it waits for a click. Undefined closes it. */
async function run({ found, open = false, more = {} }: Given, ...steps: ((view: View) => Click | undefined)[]) {
    const views: View[] = [];
    const did: string[] = [];
    const state = { open };
    const home = join(root(), "solder");
    const tools: Tools = {
        find: async () => found,
        folder: fluxerFolder,
        machine: (dir, say) => ({
            dir,
            home,
            files: { "main.mjs": "// main", "preload.cjs": "", "solder.mjs": "" },
            processes: () => (state.open ? [{ pid: 7, updater: false }] : []),
            stop() {
                did.push("close");
                state.open = false;
            },
            start: () => void did.push("start"),
            wait: async () => {},
            say,
            ...more,
        }),
    };
    const seen: View[] = [];
    await runWindow(
        {
            show: view => void views.push(view),
            async next() {
                const view = views.at(-1)!;
                seen.push(view);
                return steps.shift()?.(view);
            },
        },
        tools,
    );
    return { views, seen, did, state };
}

const click = (type: Click["type"], folder: string) => () => ({ type, folder });

test("it opens on the Fluxer it found, ready to install", async () => {
    const dir = fluxer();
    const { views, seen } = await run({ found: dir });
    assert.match(views[0]!.text, /Looking for Fluxer/);
    const { folder, install, canInstall, canRemove, busy } = seen[0]!;
    assert.deepEqual([folder, install, canInstall, canRemove, busy], [dir, "Install", true, false, false]);
});

test("an installed Solder can be updated or removed", async () => {
    const dir = fluxer(true);
    const { seen } = await run({ found: dir }, click("remove", dir));
    assert.deepEqual([seen[0]!.install, seen[0]!.canInstall, seen[0]!.canRemove], ["Update", true, true]);
    assert.equal(status(dir), "stock");
    assert.match(seen[1]!.text, /removed/);
    assert.deepEqual([seen[1]!.tone, seen[1]!.install, seen[1]!.canRemove], ["good", "Install", false]);
});

test("without Fluxer it asks for it, and browsing to it makes it ready", async () => {
    const dir = fluxer();
    const { seen } = await run({}, click("browsed", join(dir, "Fluxer.exe")));
    assert.match(seen[0]!.text, /not found.*Browse/);
    assert.equal(seen[0]!.canInstall, false);
    assert.deepEqual([seen[1]!.folder, seen[1]!.canInstall], [dir, true]);
});

test("a typed folder is checked but the box is left alone", async () => {
    const dir = fluxer();
    const { seen } = await run({ found: dir }, click("typed", join(dir, "..")), click("typed", dir.slice(0, -2)));
    assert.deepEqual([seen[1]!.folder, seen[1]!.canInstall], [undefined, true]);
    assert.deepEqual([seen[2]!.folder, seen[2]!.canInstall, seen[2]!.tone], [undefined, false, "bad"]);
});

test("what is in the box when clicking is what is used", async () => {
    const [found, typed] = [fluxer(), fluxer()];
    await run({ found }, click("install", typed));
    assert.deepEqual([status(found), status(typed)], ["stock", "patched"]);

    const { seen } = await run({ found }, click("install", "nonsense"));
    assert.equal(seen[1]!.canInstall, false);
    assert.equal(status(found), "stock");
});

test("nothing is removed from a Fluxer without Solder", async () => {
    const [found, typed] = [fluxer(true), fluxer()];
    const { seen } = await run({ found }, click("remove", typed));
    assert.deepEqual([status(found), status(typed), seen[1]!.canRemove], ["patched", "stock", false]);
    assert.doesNotMatch(seen[1]!.text, /removed/);
});

test("an open Fluxer is announced, and not closed until the click", async () => {
    const dir = fluxer();
    const result = run({ found: dir, open: true }, view => {
        assert.match(view.text, /closed and opened again.*call/);
        assert.equal(status(dir), "stock");
        return { type: "install", folder: dir };
    });
    const { did, seen } = await result;
    assert.deepEqual(did, ["close", "start"]);
    assert.match(seen[1]!.text, /installed.*starting again/);
});

test("a Fluxer opened since is closed and opened again all the same", async () => {
    const dir = fluxer();
    const open = [false, true, true, false];
    const { did } = await run(
        { found: dir, more: { processes: () => (open.shift() ? [{ pid: 7, updater: false }] : []) } },
        click("install", dir),
    );
    assert.deepEqual(did, ["close", "start"]);
});

test("while it works nothing can be clicked", async () => {
    const dir = fluxer();
    const { views } = await run({ found: dir, open: true }, click("install", dir));
    const working = views.filter(view => view.busy);
    assert.match(working[0]!.text, /Closing Fluxer/);
    for (const view of working) assert.deepEqual([view.canInstall, view.canRemove], [false, false]);
    assert.equal(views.at(-1)!.busy, false);
});

test("a failure is shown and can be tried again", async () => {
    const dir = fluxer();
    const refused = Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    const { seen } = await run({ found: dir, more: { files: { get "main.mjs"(): string { throw refused; } } } }, click("install", dir));
    assert.deepEqual([seen[1]!.text, seen[1]!.tone, seen[1]!.canInstall], [`Windows does not allow changing ${dir}.`, "bad", true]);

    const patched = fluxer(true);
    const stuck = await run({ found: patched, more: { wait: () => Promise.reject(refused), processes: () => [{ pid: 9, updater: true }] } }, click("remove", patched));
    assert.deepEqual([stuck.seen[1]!.install, stuck.seen[1]!.canRemove], ["Update", true], "the same buttons as before");

    const busy = await run({ found: dir, more: { processes: () => [{ pid: 9, updater: true }] } }, click("install", dir));
    assert.match(busy.seen[1]!.text, /Try again/);
});

test("a question to Windows that fails is shown, not fatal", async () => {
    const dir = fluxer();
    const { seen } = await run({ found: dir, more: { processes: () => { throw new Error("no PowerShell"); } } });
    assert.deepEqual([seen[0]!.text, seen[0]!.tone], ["no PowerShell", "bad"]);
});
