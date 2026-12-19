import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import { createIdleWatcher, serveIdle } from "../src/desktop/idle.ts";
import { idleFix } from "../src/plugins/idleFix.ts";

const words = (...values: number[]) => Buffer.from(Uint32Array.from(values).buffer);
const text = (value: string) => {
    const raw = Buffer.from(`${value}\0`);
    return Buffer.concat([words(raw.length), raw, Buffer.alloc(-raw.length & 3)]);
};

// Windows has no such sockets.
const wayland = { skip: process.platform === "win32" };

/** A Wayland compositor that knows only the registry and the idle notifier. */
async function compositor(t: TestContext, globals = ["wl_compositor", "wl_seat", "ext_idle_notifier_v1"]) {
    const folder = mkdtempSync(join(tmpdir(), "solder-idle-"));
    const path = join(folder, "wayland");
    const bound: string[] = [];
    let client!: Socket;
    let connections = 0;
    let notification = 0;
    let notifier = 0;
    let registry = 0;
    const send = (id: number, event: number, body = Buffer.alloc(0)) => client.write(Buffer.concat([words(id, ((8 + body.length) << 16) | event), body]));
    const server = createServer(socket => {
        client = socket;
        connections++;
        socket.on("error", () => {});
        socket.on("data", (data: Buffer) => {
            for (let at = 0; at < data.length; at += data.readUInt32LE(at + 4) >>> 16) {
                const [id, request] = [data.readUInt32LE(at), data.readUInt32LE(at + 4) & 0xffff];
                const body = data.subarray(at + 8, at + (data.readUInt32LE(at + 4) >>> 16));
                if (id === 1 && request === 1) {
                    registry = body.readUInt32LE(0);
                    globals.forEach((name, index) => send(registry, 0, Buffer.concat([words(index + 10), text(name), words(1)])));
                } else if (id === 1) send(body.readUInt32LE(0), 0, words(0));
                else if (id === registry) {
                    const name = body.subarray(8, 8 + body.readUInt32LE(4) - 1).toString();
                    assert.equal(globals[body.readUInt32LE(0) - 10], name);
                    bound.push(name);
                    if (name === "ext_idle_notifier_v1") notifier = body.readUInt32LE(body.length - 4);
                } else if (id === notifier && request === 1) notification = body.readUInt32LE(0);
            }
        });
    });
    await new Promise<void>(resolve => server.listen(path, resolve));
    t.after(() => {
        client?.destroy();
        server.close();
        rmSync(folder, { recursive: true });
    });
    return { path, bound, connections: () => connections, idled: () => send(notification, 0), resumed: () => send(notification, 1), drop: () => client.destroy() };
}

async function until(done: () => boolean) {
    for (let i = 0; i < 200 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(done(), "timed out");
}

test("the watcher follows the compositor's idle and resume events", wayland, async t => {
    const server = await compositor(t);
    let now = 1_000_000;
    const watcher = createIdleWatcher(server.path, () => now);
    assert.equal(watcher.read(), null, "unknown until connected");
    await until(() => watcher.read() !== null);
    assert.deepEqual(server.bound, ["wl_seat", "ext_idle_notifier_v1"]);
    assert.equal(watcher.read(), 1, "active is never 0, which Fluxer takes for a broken reading");
    server.idled();
    await until(() => watcher.read()! > 1);
    const first = watcher.read()!;
    now += 60_000;
    assert.equal(watcher.read(), first + 60_000);
    server.resumed();
    await until(() => watcher.read() === 1);
});

test("the watcher gives no reading without a notifier, and does not keep retrying", wayland, async t => {
    const server = await compositor(t, ["wl_seat"]);
    const watcher = createIdleWatcher(server.path);
    watcher.read();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(watcher.read(), null);
    assert.equal(server.connections(), 1);
});

test("the watcher reconnects after the compositor drops it", wayland, async t => {
    const server = await compositor(t);
    const watcher = createIdleWatcher(server.path);
    await until(() => watcher.read() !== null);
    server.drop();
    await until(() => watcher.read() === null);
    await until(() => watcher.read() === 1);
    assert.equal(server.connections(), 2);
});

test("the watcher survives a missing socket or no Wayland at all", async () => {
    const watcher = createIdleWatcher("/nonexistent/wayland");
    watcher.read();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(watcher.read(), null);
    assert.equal(createIdleWatcher(undefined).read(), null);
});

test("only Solder's own address reports the idle time", async () => {
    const handler = serveIdle(() => new Response("fluxer"), async () => ({ idle: 5, away: true }));
    assert.equal(await (await handler(new Request("https://app.invalid/index.html"))).text(), "fluxer");
    const response = await handler(new Request("https://app.invalid/solder/idle"));
    assert.deepEqual(await response.json(), { idle: 5, away: true });
    assert.equal(response.headers.get("cache-control"), "no-store");
});

function fixed() {
    const state = { now: 1_000_000, updates: 0, minutes: 10, answer: { idle: null as number | null, away: false }, fail: false };
    const scope: { SolderIdle?: { read(): number | undefined; away(): boolean; limit(): number; check(): Promise<void> } } = {};
    const plugin = idleFix(() => ({ find: () => ({ updateIdleState: () => void state.updates++ }), option: () => state.minutes }) as unknown as Solder, {
        scope,
        now: () => state.now,
        async ask() {
            if (state.fail) throw new Error("gone");
            return state.answer;
        },
    });
    return { plugin, state, scope };
}

test("IdleFix passes readings on, ages them, and falls back when there are none", async t => {
    const { plugin, state, scope } = fixed();
    plugin.start!();
    t.after(() => plugin.stop!());
    const check = () => scope.SolderIdle!.check();
    await check();
    assert.equal(scope.SolderIdle!.read(), undefined, "Fluxer's own reading is used");
    state.answer = { idle: 30_000, away: false };
    await check();
    state.now += 9_000;
    assert.equal(scope.SolderIdle!.read(), 39_000);
    state.answer = { idle: 1, away: true };
    await check();
    assert.equal(scope.SolderIdle!.read(), 1);
    assert.equal(scope.SolderIdle!.away(), true);
    state.fail = true;
    const before = state.updates;
    await check();
    assert.deepEqual([scope.SolderIdle!.read(), scope.SolderIdle!.away()], [undefined, false]);
    assert.equal(state.updates, before + 1);
    plugin.stop!();
    assert.equal(scope.SolderIdle, undefined);
});

test("IdleFix gives the timeout in milliseconds and applies a new one at once", t => {
    const { plugin, state, scope } = fixed();
    plugin.start!();
    t.after(() => plugin.stop!());
    assert.equal(scope.SolderIdle!.limit(), 600_000);
    state.minutes = 3;
    const before = state.updates;
    plugin.optionsChanged!();
    assert.equal(scope.SolderIdle!.limit(), 180_000);
    assert.equal(state.updates, before + 1);
    assert.equal(plugin.options!.minutes.default, 10, "Fluxer's own timeout");
});

// Fluxer's compiled class, cut down to the parts the patches touch.
const SOURCE =
    'm(e,t,s){t.r=new class{idle=!1;afk=!1;afkThresholdMs=3e5;recordActivity(){this.applyInactiveDuration(0)}async updateIdleStateFromSystem(e){var t;let s=(t=await e.getSystemIdleTimeMs(),!Number.isFinite(t)||t<0?null:Math.floor(t));this.seen=s;this.applyInactiveDuration(s)}applyInactiveDuration(e){this.idle=e>=6e5,this.afk=e>=this.afkThresholdMs}}}';

function patchedIdle(window: object) {
    const { patches } = idleFix(() => ({}) as Solder);
    const { applied, source } = patchSource(SOURCE, patches!);
    assert.equal(applied.length, patches!.length);
    const exports: { r?: any } = {};
    new Function("window", `return { ${source} }`)(window).m({}, exports);
    return exports.r;
}

test("the idle patches use Solder's reading, and Fluxer's without one", async () => {
    const electron = { getSystemIdleTimeMs: async () => 0 };
    const idle = patchedIdle({ SolderIdle: { read: () => 700_000, away: () => false, limit: () => 600_000 } });
    await idle.updateIdleStateFromSystem(electron);
    assert.deepEqual([idle.seen, idle.idle, idle.afk], [700_000, true, true]);
    for (const window of [{}, { SolderIdle: { read: () => undefined, away: () => false, limit: () => 600_000 } }]) {
        const plain = patchedIdle(window);
        await plain.updateIdleStateFromSystem(electron);
        assert.deepEqual([plain.seen, plain.idle], [0, false]);
    }
});

test("the timeout moves the idle status only, not the AFK state", () => {
    let limit = 120_000;
    const idle = patchedIdle({ SolderIdle: { read: () => 1, away: () => false, limit: () => limit } });
    idle.applyInactiveDuration(119_999);
    assert.deepEqual([idle.idle, idle.afk], [false, false]);
    idle.applyInactiveDuration(120_000);
    assert.deepEqual([idle.idle, idle.afk], [true, false]);
    limit = 1_800_000;
    idle.applyInactiveDuration(700_000);
    assert.deepEqual([idle.idle, idle.afk], [false, true]);
    const plain = patchedIdle({});
    plain.applyInactiveDuration(599_999);
    assert.equal(plain.idle, false);
    plain.applyInactiveDuration(600_000);
    assert.equal(plain.idle, true);
});

test("a locked screen is idle at once, until it is unlocked", () => {
    let away = true;
    const idle = patchedIdle({ SolderIdle: { read: () => 1, away: () => away, limit: () => 600_000 } });
    idle.recordActivity();
    assert.deepEqual([idle.idle, idle.afk], [true, true]);
    away = false;
    idle.recordActivity();
    assert.deepEqual([idle.idle, idle.afk], [false, false]);
});
