// SPDX-License-Identifier: GPL-3.0-or-later
// Test driver: starts a Fluxer and watches it. It injects nothing.

import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

import { createPipeClient } from "./cdp.ts";

export const ALREADY_RUNNING = "Fluxer is already running. Quit it from the tray and run solder again.";

interface Options {
    command?: string;
    env?: NodeJS.ProcessEnv;
    timeout?: number;
}

export async function launch({ command = "/usr/bin/fluxer", env = process.env, timeout = 60_000 }: Options) {
    // A pipe, not a port: only this process can drive the logged-in app.
    const child = spawn(command, ["--remote-debugging-pipe"], {
        env,
        stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    });
    const exited = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", code => resolve(code));
    });

    /** targetId -> sessionId of every hooked page. */
    const pages = new Map<string, string>();
    const seen = new Set<string>();
    let hooked: () => void;
    let failed: (error: unknown) => void;
    const firstPage = new Promise<void>((resolve, reject) => {
        hooked = resolve;
        failed = reject;
    });

    async function hook(targetId: string) {
        const { sessionId } = await client.send("Target.attachToTarget", { targetId, flatten: true });
        pages.set(targetId, sessionId);
        hooked();
    }

    const client = createPipeClient(child.stdio[3] as Writable, child.stdio[4] as Readable, ({ method, params }) => {
        if (method === "Target.targetDestroyed") {
            pages.delete(params.targetId);
            seen.delete(params.targetId);
            return;
        }
        const info = params?.targetInfo;
        if (!info || info.type !== "page" || !info.url.startsWith("fluxer-app:") || seen.has(info.targetId)) return;
        seen.add(info.targetId);
        hook(info.targetId).catch(error => {
            // A window that closed while being hooked is not a launch failure.
            if (seen.has(info.targetId)) failed(error);
        });
    });

    let timer: NodeJS.Timeout | undefined;
    try {
        // A second instance exits at once, so this call may never be answered.
        client.send("Target.setDiscoverTargets", { discover: true }).catch(() => {});
        await Promise.race([
            firstPage,
            exited.then(code => {
                throw new Error(code === 0 ? ALREADY_RUNNING : `Fluxer exited with code ${code} before opening a window.`);
            }),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error("Fluxer opened no window in time.")), timeout);
            }),
        ]);
    } catch (error) {
        // The pipe often closes a moment before the exit is reported.
        const code = await Promise.race([exited, delay(2000, undefined, { ref: false })]);
        child.kill();
        throw code === 0 ? new Error(ALREADY_RUNNING) : error;
    } finally {
        clearTimeout(timer);
    }

    return { child, exited, pages, send: client.send };
}
