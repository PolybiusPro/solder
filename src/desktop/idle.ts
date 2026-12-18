// SPDX-License-Identifier: GPL-3.0-or-later
// Electron's idle time stays at 0 on KDE Wayland, so this asks the compositor, through the
// ext_idle_notifier_v1 protocol. It takes a dozen messages on a socket, so no Wayland library.

import { execFile } from "node:child_process";
import { connect, type Socket } from "node:net";
import { resolve } from "node:path";
import { promisify } from "node:util";

export interface IdleState {
    /** Milliseconds since the last input, or null if the compositor does not say. */
    idle: number | null;
    /** The screen is locked or the machine is going to sleep. */
    away: boolean;
}

type Handler = (request: Request) => Response | Promise<Response>;

const PATH = "/solder/idle";
/** The compositor reports after this long without input. */
const THRESHOLD_MS = 1000;
/** Object ids: the display is always 1, the rest are ours to pick, in order of creation. */
const ID = { display: 1, registry: 2, sync: 3, seat: 4, notifier: 5, notification: 6 };

export function waylandSocket(env = process.env): string | undefined {
    const { WAYLAND_DISPLAY: name, XDG_RUNTIME_DIR: folder } = env;
    return name && (name.startsWith("/") || folder) ? resolve(folder ?? "/", name) : undefined;
}

function words(...values: number[]): Buffer {
    const out = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => out.writeUInt32LE(value, index * 4));
    return out;
}

/** A string on the wire: its length, then its bytes with a NUL, padded to 4. */
function text(value: string): Buffer {
    const raw = Buffer.from(`${value}\0`);
    return Buffer.concat([words(raw.length), raw, Buffer.alloc(-raw.length & 3)]);
}

export function createIdleWatcher(path: string | undefined, now: () => number = Date.now) {
    let socket: Socket | undefined;
    let ready = false;
    let unsupported = path === undefined;
    let since: number | null = null;

    function open() {
        const globals = new Map<string, number>();
        let pending = Buffer.alloc(0);
        const current = connect(path!);
        socket = current;

        const send = (id: number, request: number, ...body: Buffer[]) => {
            const size = 8 + body.reduce((total, part) => total + part.length, 0);
            current.write(Buffer.concat([words(id, (size << 16) | request), ...body]));
        };
        const bind = (name: string, id: number) => send(ID.registry, 0, words(globals.get(name)!), text(name), words(1, id));

        function receive(id: number, event: number, body: Buffer) {
            if (id === ID.registry && event === 0) {
                const name = body.toString("utf8", 8, 8 + body.readUInt32LE(4) - 1);
                if (!globals.has(name)) globals.set(name, body.readUInt32LE(0));
            } else if (id === ID.sync) {
                if (!globals.has("wl_seat") || !globals.has("ext_idle_notifier_v1")) {
                    unsupported = true;
                    current.destroy();
                    return;
                }
                bind("wl_seat", ID.seat);
                bind("ext_idle_notifier_v1", ID.notifier);
                // The kind that respects idle inhibitors, so a film or a call counts as activity.
                send(ID.notifier, 1, words(ID.notification, THRESHOLD_MS, ID.seat));
                ready = true;
            } else if (id === ID.notification) since = event === 0 ? now() - THRESHOLD_MS : null;
            else if (id === ID.display && event === 0) current.destroy();
        }

        current.on("data", (data: Buffer) => {
            pending = Buffer.concat([pending, data]);
            while (pending.length >= 8) {
                const head = pending.readUInt32LE(4);
                const size = head >>> 16;
                if (size < 8) return void current.destroy();
                if (pending.length < size) return;
                const message = pending.subarray(0, size);
                pending = pending.subarray(size);
                receive(message.readUInt32LE(0), head & 0xffff, message.subarray(8));
            }
        });
        current.on("error", () => {});
        current.on("close", () => {
            socket = undefined;
            ready = false;
            since = null;
        });
        current.unref();

        send(ID.display, 1, words(ID.registry));
        send(ID.display, 0, words(ID.sync));
    }

    return {
        /** Connects on first use, and again if the connection was lost. */
        read(): number | null {
            if (!socket && !unsupported) open();
            if (!ready) return null;
            // Fluxer takes a long run of zeros for a broken reading, so active is 1.
            return since === null ? 1 : Math.max(1, now() - since);
        },
    };
}

const run = promisify(execFile);

/** Electron has no lock events on Linux. Desktops without this service count as unlocked. */
export async function screenLocked(): Promise<boolean> {
    const name = "org.freedesktop.ScreenSaver";
    const args = ["call", "--session", "--timeout", "2", "-d", name, "-o", "/org/freedesktop/ScreenSaver", "-m", `${name}.GetActive`];
    return run("gdbus", args).then(
        ({ stdout }) => stdout.startsWith("(true"),
        () => false,
    );
}

/** Answers Solder's own address on Fluxer's scheme and leaves the rest to Fluxer. */
export function serveIdle(handler: Handler, state: () => Promise<IdleState>): Handler {
    return async request => {
        if (new URL(request.url).pathname !== PATH) return handler(request);
        return Response.json(await state(), { headers: { "cache-control": "no-store" } });
    };
}
