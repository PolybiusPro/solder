// SPDX-License-Identifier: GPL-3.0-or-later
// Runs in Fluxer's main process, before Fluxer's own code.

import { createRequire } from "node:module";
import { join } from "node:path";
import { app, BrowserWindow, powerMonitor, protocol, session } from "electron";

import { serveGames } from "./games.ts";
import { createIdleWatcher, screenLocked, serveIdle, waylandSocket } from "./idle.ts";
import { relaxHandler } from "./policy.ts";
import { keepAfterUpdates } from "./update.ts";
import { WINDOWS } from "./windows.ts";
import { createWindowsFinder } from "./windowsGames.ts";

const preload = { type: "frame", filePath: join(import.meta.dirname, "preload.cjs") } as const;

if (WINDOWS) {
    try {
        // The same copy that Fluxer is about to load.
        const velopack = createRequire(join(app.getAppPath(), "package.json"))("velopack");
        keepAfterUpdates(velopack, join(import.meta.dirname, "solder.mjs"));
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

const handle = protocol.handle.bind(protocol);
protocol.handle = (scheme, handler) => handle(scheme, scheme === "fluxer-app" ? serveIdle(serveGames(relaxHandler(handler), findGames), idleState) : handler);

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
