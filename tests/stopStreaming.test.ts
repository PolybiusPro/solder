import assert from "node:assert/strict";
import { test } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import { stopStreaming } from "../src/plugins/stopStreaming.ts";

// Cut from Fluxer's minified call panel.
const PANEL =
    'children:[(0,n.jsx)(x.m_,{text:eo,children:(0,n.jsx)(g.A,{offset:-2,children:(0,n.jsx)("button",{type:"button",className:R.uH,onClick:()=>{let t=()=>ej.default.disconnectFromVoiceChannel("user");et?(0,P.Rw)(e,t):t()},"aria-label":eo,"data-flx":"voice.voice-connection-status.voice-connection-status-inner.control-button",children:(0,n.jsx)(eB.I,{weight:"fill",className:R.Kk,"data-flx":"voice.voice-connection-status.voice-connection-status-inner.icon"})})})})]})]})';
const CLASSES = { button: "b", icon: "i" };

function running(stop: () => Promise<unknown> = async () => {}) {
    const engine = {
        participants: { x: { isLocal: false, isScreenShareEnabled: true }, me: { isLocal: true, isScreenShareEnabled: false } },
        stopped: [] as unknown[],
        setScreenShareEnabled(...args: unknown[]) {
            this.stopped.push(args);
            return stop();
        },
    };
    const toasts: any[] = [];
    const React = { createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children }) };
    const solder = {
        find(path: string, name?: string) {
            if (path.endsWith("MediaEngineFacade.ts")) return engine;
            if (name === "createToast") return (toast: any) => void toasts.push(toast);
            return path.startsWith("npm/react") ? React : undefined;
        },
    } as unknown as Solder;
    const scope: any = {};
    const plugin = stopStreaming(() => solder, () => scope);
    plugin.start!();
    return { engine, toasts, scope, plugin, draw: () => scope.SolderStopStreaming(CLASSES) };
}

test("the button goes right of the disconnect button, with its classes", () => {
    const { plugin } = running();
    const { source } = patchSource(PANEL, plugin.patches!);
    assert.ok(source.startsWith(PANEL.slice(0, -"]})]})".length)));
    assert.ok(source.endsWith('inner.icon"})})})}),window.SolderStopStreaming?.({button:R.uH,icon:R.Kk})]})]})'), source);
});

test("it is there only while you stream, whoever else does", () => {
    const { engine, draw } = running();
    assert.equal(draw(), null);
    engine.participants.me.isScreenShareEnabled = true;
    assert.deepEqual([draw().props["aria-label"], draw().props.className], ["Stop streaming", "b"]);
    engine.participants = {} as any;
    assert.equal(draw(), null, "between calls");
});

test("clicking stops the stream and leaves the call alone", async () => {
    const { engine, draw, toasts } = running();
    engine.participants.me.isScreenShareEnabled = true;
    await draw().props.onClick();
    assert.deepEqual([engine.stopped, toasts], [[[false]], []]);
});

test("a stream that will not stop is said, not left looking stopped", async () => {
    const { engine, draw, toasts } = running(() => Promise.reject(new Error("busy")));
    engine.participants.me.isScreenShareEnabled = true;
    await draw().props.onClick();
    assert.equal(toasts.length, 1);
    assert.match(toasts[0].children, /still be streaming/);
});

test("turning it off takes the button away", () => {
    const { plugin, scope } = running();
    plugin.stop!();
    assert.equal(scope.SolderStopStreaming, undefined);
});
