// SPDX-License-Identifier: GPL-3.0-or-later
// Runs in Fluxer's main process, before Fluxer's own code.

import { join } from "node:path";
import { app, BrowserWindow, powerMonitor, protocol, session } from "electron";

import { serveGames } from "./games.ts";
import { createIdleWatcher, screenLocked, serveIdle, waylandSocket } from "./idle.ts";
import { relaxHandler } from "./policy.ts";

const preload = { type: "frame", filePath: join(import.meta.dirname, "preload.cjs") } as const;

// Chromium on Linux has no speech without this.
app.commandLine?.appendSwitch("enable-speech-dispatcher");

const watcher = createIdleWatcher(waylandSocket());
let sleeping = false;
const idleState = async () => ({ idle: watcher.read(), away: sleeping || (await screenLocked()) });

const handle = protocol.handle.bind(protocol);
protocol.handle = (scheme, handler) => handle(scheme, scheme === "fluxer-app" ? serveIdle(serveGames(relaxHandler(handler)), idleState) : handler);

app.on("session-created", created => void created.registerPreloadScript(preload));
void app.whenReady().then(() => {
    session.defaultSession.registerPreloadScript(preload);
    // Told at once, as the next check may come too late.
    const sleep = (on: boolean) => () => {
        sleeping = on;
        for (const window of BrowserWindow.getAllWindows()) {
            window.webContents.executeJavaScript("void window.SolderIdle?.check()").catch(() => {});
        }
    };
    powerMonitor.on("suspend", sleep(true));
    powerMonitor.on("resume", sleep(false));
});
