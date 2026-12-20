import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import { createSolder, type Solder } from "../src/core/solder.ts";
import type { PatcherResult, UpdateState } from "../src/desktop/updater.ts";
import { createUpdates, describeUpdate, updater } from "../src/plugins/updater.ts";

const HEADER =
    '(0,n.jsx)("button",{type:"button",className:u.rB,onClick:l,disabled:"updating"===i,children:(0,n.jsx)(r,{className:"updating"===i?u.Do:u.l_})});let q=0;return[!q&&(0,n.jsx)(ex,{"data-flx":"channel.channel-header.updater-icon"}),!q&&1]';
const CLASSES = { button: "b", icon: "i" };
const COMMAND = "curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash";
const BASE: UpdateState = { version: "1.1.0", clone: false, patcher: false };
const settle = () => new Promise(resolve => setImmediate(resolve));

interface Given {
    /** What the main process answers. Undefined makes it fail. */
    state?: UpdateState;
    result?: PatcherResult;
    canRestart?: boolean;
    canCopy?: boolean;
}

function running(t: TestContext, given: Given = {}) {
    const { result = "done", canRestart = true, canCopy = true } = given;
    const main = { state: given.state };
    const did: string[] = [];
    const toasts: string[] = [];
    const scope: any = {};
    let patchers = 0;
    const answer = async (what: string) => {
        did.push(what);
        if (!main.state) throw new Error("no answer");
        return main.state;
    };
    const React = {
        createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children }),
        useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
    };
    const updates = createUpdates(() => solder, {
        state: () => answer("state"),
        check: () => answer("check"),
        async patcher() {
            patchers++;
            await settle();
            if (result === "done" && main.state) main.state = { ...main.state, patcher: false };
            return result;
        },
        async copy(text) {
            if (!canCopy) throw new Error("not allowed");
            did.push(text);
        },
    });
    const real: Solder = createSolder({
        map: null,
        plugins: [updater(() => solder, updates, () => scope)],
        storage: { getItem: () => null, setItem() {} },
        warn: assert.fail,
    });
    const found: Record<string, unknown> = {
        createToast: (toast: any) => void toasts.push(toast.children),
        flushPendingPersistWrites: () => void did.push("flush"),
        relaunchDesktopApp: canRestart ? async () => void did.push("restart") : undefined,
    };
    const solder: Solder = { ...real, find: (path: string, name?: string) => (path.startsWith("npm/react") ? React : name && found[name]) };
    t.after(() => solder.setEnabled("Updater", false));
    const render = () => {
        const { type, props } = scope.SolderUpdater(CLASSES);
        return type(props);
    };
    return { solder, updates, main, did, toasts, scope, render, patchers: () => patchers };
}

async function started(t: TestContext, given: Given) {
    const run = running(t, given);
    run.solder.startPlugins();
    await settle();
    run.did.length = 0;
    return run;
}

test("the button goes beside Fluxer's own, with its classes", t => {
    const { solder } = running(t);
    const { source } = patchSource(HEADER, solder.plugins[0]!.patches!);
    assert.ok(source.includes('"channel.channel-header.updater-icon"}),!q&&window.SolderUpdater?.({button:u.rB,icon:u.l_}),!q&&1]'), source);
});

test("there is no button without an update", async t => {
    const run = running(t, { state: BASE });
    run.solder.startPlugins();
    assert.equal(run.render(), null, "before the first answer");
    await settle();
    assert.equal(run.render(), null);
});

test("a waiting update is offered, and clicking restarts Fluxer once its settings are saved", async t => {
    const { render, did, toasts } = await started(t, { state: { ...BASE, ready: "1.2.0" } });
    const { props } = render();
    assert.deepEqual([props["aria-label"], props.className], ["Restart to update Solder", "b"]);
    await props.onClick();
    assert.deepEqual([did, toasts], [["flush", "restart"], []]);
});

test("a stale patcher is updated before the restart, with one password box however often it is clicked", async t => {
    const { render, did, patchers } = await started(t, { state: { ...BASE, ready: "1.2.0", patcher: true } });
    await Promise.all([render().props.onClick(), render().props.onClick()]);
    assert.equal(patchers(), 1);
    assert.deepEqual(did.filter(what => what === "restart"), ["restart"]);
});

test("a closed password box changes nothing", async t => {
    const { render, did, toasts } = await started(t, { state: { ...BASE, ready: "1.2.0", patcher: true }, result: "dismissed" });
    await render().props.onClick();
    assert.deepEqual([did, toasts], [[], []]);
    assert.equal(render().props["aria-label"], "Restart to update Solder");
});

test("where no password can be asked for, the install command is given instead", async t => {
    const state = { ...BASE, ready: "1.2.0", patcher: true };
    const copied = await started(t, { state, result: "unavailable" });
    await copied.render().props.onClick();
    assert.deepEqual(copied.did, [COMMAND]);
    assert.match(copied.toasts.join(), /Quit Fluxer.*copied.*terminal/);

    const shown = await started(t, { state, result: "unavailable", canCopy: false });
    await shown.render().props.onClick();
    assert.ok(shown.toasts.join().includes(COMMAND));
});

test("a stale patcher alone needs no restart", async t => {
    const { render, did } = await started(t, { state: { ...BASE, patcher: true } });
    assert.equal(render().props["aria-label"], "Finish updating Solder");
    await render().props.onClick();
    assert.deepEqual(did, ["state"]);
    assert.equal(render(), null);
});

test("if Fluxer cannot restart itself, it says to quit and open it", async t => {
    const { render, toasts } = await started(t, { state: { ...BASE, ready: "1.2.0" }, canRestart: false });
    await render().props.onClick();
    assert.match(toasts.join(), /Quit Fluxer and open it again/);
});

test("it checks at start and every 6 hours, and stops when turned off", t => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { solder, did, scope } = running(t, { state: BASE });
    solder.startPlugins();
    assert.deepEqual(did, ["check"]);
    t.mock.timers.tick(6 * 60 * 60_000);
    assert.deepEqual(did, ["check", "check"]);
    solder.setEnabled("Updater", false);
    t.mock.timers.tick(12 * 60 * 60_000);
    assert.deepEqual(did, ["check", "check"]);
    assert.equal(scope.SolderUpdater, undefined);
});

test("a check that cannot be made is ignored", async t => {
    const { render, toasts, solder } = await started(t, {});
    assert.deepEqual([render(), toasts, solder.errors], [null, [], []]);
});

test("the settings line says where things stand", () => {
    for (const [state, phase, expected] of [
        [undefined, "idle", { text: "Solder" }],
        [BASE, "idle", { text: "Solder 1.1.0", button: "Check for Updates" }],
        [BASE, "checking", { text: "Solder 1.1.0. Checking..." }],
        [BASE, "checked", { text: "Solder 1.1.0. Up to date.", button: "Check for Updates" }],
        [{ ...BASE, error: "offline" }, "checked", { text: "Solder 1.1.0. Could not check for updates: offline", button: "Check for Updates" }],
        [{ ...BASE, ready: "1.2.0" }, "checked", { text: "Solder 1.1.0. Version 1.2.0 is ready.", button: "Restart to update" }],
        [{ ...BASE, ready: "1.2.0", error: "offline" }, "checked", { text: "Solder 1.1.0. Version 1.2.0 is ready.", button: "Restart to update" }],
        [{ ...BASE, patcher: true }, "idle", { text: "Solder 1.1.0. One step is left, which needs your password.", button: "Finish updating" }],
        [{ ...BASE, clone: true }, "idle", { text: "Solder 1.1.0, built from source. It does not update itself." }],
    ] as const) {
        assert.deepEqual(describeUpdate(state, phase), expected);
    }
});

test("a check that gets no answer does not pass for being up to date", async t => {
    const { updates, main } = await started(t, { state: BASE });
    main.state = undefined;
    await updates.check();
    assert.equal(updates.current()?.error, "no answer");
});
