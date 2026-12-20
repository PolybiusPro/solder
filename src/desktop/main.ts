// SPDX-License-Identifier: GPL-3.0-or-later
// Runs in Fluxer's main process, before Fluxer's own code.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { app, BrowserWindow, net, powerMonitor, protocol, session } from "electron";

import { swap } from "./files.ts";
import { serveGames } from "./games.ts";
import { createIdleWatcher, screenLocked, serveIdle, waylandSocket } from "./idle.ts";
import { relaxHandler } from "./policy.ts";
import { SYSTEM } from "./service.ts";
import { keepAfterUpdates } from "./update.ts";
import { createUpdater, serveUpdates } from "./updater.ts";
import { WINDOWS } from "./windows.ts";
import { createWindowsFinder } from "./windowsGames.ts";

/** Put in by build.mjs. */
declare const SOLDER_VERSION: string;

const home = import.meta.dirname;
const preload = { type: "frame", filePath: join(home, "preload.cjs") } as const;

if (WINDOWS) {
    try {
        // The same copy that Fluxer is about to load.
        const velopack = createRequire(join(app.getAppPath(), "package.json"))("velopack");
        keepAfterUpdates(velopack, join(home, "solder.mjs"));
    } catch (error) {
        console.error("[Solder] will not survive a Fluxer update:", error);
    }
}

// Chromium on Linux has no speech without this.
app.commandLine?.appendSwitch("enable-speech-dispatcher");

const findGames = WINDOWS ? createWindowsFinder() : undefined;
const watcher = createIdleWatcher(waylandSocket());
let sleeping = false;
let locked = false;
const idleState = WINDOWS
    ? // Whole seconds. Fluxer takes a long run of zeros for a broken reading, so active is 1.
      async () => ({ idle: Math.max(1, powerMonitor.getSystemIdleTime() * 1000), away: sleeping || locked })
    : async () => ({ idle: watcher.read(), away: sleeping || (await screenLocked()) });

const clone = existsSync(join(home, "..", "package.json"));
const updater = createUpdater(
    {
        home,
        version: SOLDER_VERSION,
        clone,
        patcher: WINDOWS ? undefined : join(SYSTEM.lib, "solder.mjs"),
        // Unlike Node's, this goes through the system's proxy.
        fetch: url => net.fetch(url, { headers: { "User-Agent": "Solder" }, signal: AbortSignal.timeout(60_000) }),
        copyAsRoot: (from, to) =>
            new Promise((done, fail) => {
                const child = execFile("pkexec", ["install", "-m", "644", from, to]);
                child.once("error", fail);
                child.once("close", code => done(code ?? 1));
            }),
    },
    process.env.SOLDER_RELEASE,
);

if (!clone) {
    const finish = () => {
        try {
            swap(home);
        } catch (error) {
            console.error("[Solder] not updated, will try again on the next quit:", error);
        }
    };
    // Fluxer's own restart skips will-quit, and its forced shutdown skips quit as well.
    app.on("quit", finish);
    process.on("exit", finish);
}

const handle = protocol.handle.bind(protocol);
const serve = (handler: Parameters<typeof relaxHandler>[0]) =>
    serveUpdates(serveIdle(serveGames(relaxHandler(handler), findGames), idleState), updater);
protocol.handle = (scheme, handler) => handle(scheme, scheme === "fluxer-app" ? serve(handler) : handler);

app.on("session-created", created => void created.registerPreloadScript(preload));
void app.whenReady().then(() => {
    session.defaultSession.registerPreloadScript(preload);
    // Told at once, as the next check may come too late.
    const tell = (change: () => void) => () => {
        change();
        for (const window of BrowserWindow.getAllWindows()) {
            window.webContents.executeJavaScript("void window.SolderIdle?.check()").catch(() => {});
        }
    };
    powerMonitor.on("suspend", tell(() => (sleeping = true)));
    powerMonitor.on("resume", tell(() => (sleeping = false)));
    // Never sent on Linux.
    powerMonitor.on("lock-screen", tell(() => (locked = true)));
    powerMonitor.on("unlock-screen", tell(() => (locked = false)));
});
