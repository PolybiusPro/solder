import assert from "node:assert/strict";
import { test } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import { createSolder, type Solder } from "../src/core/solder.ts";
import { gameActivity } from "../src/plugins/gameActivity.ts";
import { gameActivityToggle } from "../src/plugins/gameActivityToggle.ts";

const CLASSES = { button: "b", active: "red", icon: "i" };

function running(enabled: Record<string, boolean>) {
    const saved: Record<string, string> = { "solder:plugins": JSON.stringify(enabled) };
    const toasts: any[] = [];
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
        plugins: [
            gameActivity(() => solder, { scope: {}, now: () => 0, ask: async () => [] }),
            gameActivityToggle(() => solder, () => scope),
        ],
        storage: { getItem: key => saved[key] ?? null, setItem: (key, value) => void (saved[key] = value) },
        warn: assert.fail,
    });
    const solder: Solder = {
        ...real,
        find: (path: string, name?: string) =>
            path.startsWith("npm/react") ? React : name === "createToast" ? (toast: any) => void toasts.push(toast) : undefined,
    };
    solder.startPlugins();
    const render = () => {
        const { type, props } = scope.SolderGameToggle(CLASSES);
        return type(props);
    };
    return { solder, scope, toasts, render, renders: () => renders };
}

test("the button switches the game on and off and says which it is", t => {
    const { solder, toasts, render, renders } = running({ GameActivity: true, GameActivityToggle: true });
    t.after(() => solder.setEnabled("GameActivity", false));
    assert.deepEqual([render().props["aria-checked"], render().props.className], [true, "b"]);
    render().props.onClick();
    assert.equal(solder.option("GameActivity", "show"), false);
    assert.deepEqual([render().props["aria-checked"], render().props.className], [false, "b red"]);
    assert.ok(renders() > 0, "redrawn");
    render().props.onClick();
    assert.equal(render().props["aria-checked"], true);
    solder.setOption("GameActivity", "show", false);
    assert.equal(render().props["aria-checked"], false, "switched in the settings");
    assert.equal(toasts.length, 0);
});

test("with GameActivity off the button turns it on, and says a reload is needed", t => {
    const { solder, toasts, render } = running({ GameActivityToggle: true });
    t.after(() => solder.setEnabled("GameActivity", false));
    assert.equal(render().props["aria-checked"], false);
    render().props.onClick();
    assert.equal(solder.isEnabled("GameActivity"), true);
    assert.equal(render().props["aria-checked"], true);
    assert.match(toasts[0].children, /Reload/);
});

test("a button still on screen goes when its plugin is turned off", () => {
    const { solder, scope, render, renders } = running({ GameActivityToggle: true });
    const { type, props } = scope.SolderGameToggle(CLASSES);
    render();
    const before = renders();
    solder.setEnabled("GameActivityToggle", false);
    assert.ok(renders() > before);
    assert.equal(type(props), null);
    assert.equal(scope.SolderGameToggle, undefined);
});

test("the button goes first in Fluxer's row, with the classes of the mute button", () => {
    const source =
        'x=(0,l.jsxs)("div",{className:ir.gO,"data-flx":"app.user-area.user-area-inner.controls-container",children:[(0,l.jsx)("button",{className:(0,am.$)(ir.uH,W&&ir.vu,z&&ir.r9),children:(0,l.jsx)(iR.z,{weight:"fill",className:ir.pd,"data-flx":"icon"})})]})';
    const { applied, source: patched } = patchSource(source, gameActivityToggle(() => ({}) as Solder).patches!);
    assert.equal(applied.length, 1);
    assert.ok(patched.includes("children:[window.SolderGameToggle?.({button:ir.uH,active:ir.vu,icon:ir.pd}),(0,l.jsx)"));
});
