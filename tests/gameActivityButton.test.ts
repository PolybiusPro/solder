import assert from "node:assert/strict";
import { test } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import { createSolder, type Solder } from "../src/core/solder.ts";
import { gameActivity } from "../src/plugins/gameActivity.ts";

const CLASSES = { button: "b", active: "red", icon: "i" };

/** GameActivity switched on, with no game running. */
function running(t: { after(done: () => void): void }) {
    const saved: Record<string, string> = { "solder:plugins": JSON.stringify({ GameActivity: true }) };
    const scope: any = {};
    let renders = 0;
    let subscribed: (() => void) | undefined;
    const React = {
        createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children }),
        useSyncExternalStore(subscribe: (changed: () => void) => () => void, get: () => unknown) {
            subscribed ??= subscribe(() => void renders++);
            return get();
        },
    };
    const real: Solder = createSolder({
        map: null,
        plugins: [gameActivity(() => solder, { scope, now: () => 0, ask: async () => [] })],
        storage: { getItem: key => saved[key] ?? null, setItem: (key, value) => void (saved[key] = value) },
        warn: assert.fail,
    });
    const solder: Solder = { ...real, find: (path: string) => (path.startsWith("npm/react") ? React : undefined) };
    solder.startPlugins();
    t.after(() => solder.setEnabled("GameActivity", false));
    assert.equal(typeof scope.SolderGameButton, "function", "the button is there");
    const { type, props } = scope.SolderGameButton(CLASSES);
    return { solder, scope, render: () => type(props), renders: () => renders };
}

test("GameActivity has its button with no game running, and it stays when switched off", t => {
    const { solder, render, renders } = running(t);
    assert.deepEqual([render().props["aria-checked"], render().props.className], [true, "b"]);
    render().props.onClick();
    assert.equal(solder.option("GameActivity", "show"), false);
    assert.deepEqual([render().props["aria-checked"], render().props.className], [false, "b red"]);
    assert.ok(renders() > 0, "redrawn");
    render().props.onClick();
    assert.equal(render().props["aria-checked"], true);
    solder.setOption("GameActivity", "show", false);
    assert.equal(render().props["aria-checked"], false, "switched in the settings");
});

test("the button can be left out in the settings, at once", t => {
    const { solder, render, renders } = running(t);
    render();
    const before = renders();
    solder.setOption("GameActivity", "button", false);
    assert.ok(renders() > before, "redrawn");
    assert.equal(render(), null);
    solder.setOption("GameActivity", "button", true);
    assert.equal(render().props["aria-checked"], true);
});

test("a button still on screen goes when GameActivity is turned off", t => {
    const { solder, scope, render, renders } = running(t);
    render();
    const before = renders();
    solder.setEnabled("GameActivity", false);
    assert.ok(renders() > before);
    assert.equal(render(), null);
    assert.equal(scope.SolderGameButton, undefined);
});

test("the button goes first in Fluxer's row, with the classes of the mute button", () => {
    const source =
        'x=(0,l.jsxs)("div",{className:ir.gO,"data-flx":"app.user-area.user-area-inner.controls-container",children:[(0,l.jsx)("button",{className:(0,am.$)(ir.uH,W&&ir.vu,z&&ir.r9),children:(0,l.jsx)(iR.z,{weight:"fill",className:ir.pd,"data-flx":"icon"})})]})';
    const { applied, source: patched } = patchSource(source, gameActivity(() => ({}) as Solder).patches!);
    assert.equal(applied.length, 1);
    assert.ok(patched.includes("children:[window.SolderGameButton?.({button:ir.uH,active:ir.vu,icon:ir.pd}),(0,l.jsx)"));
});
