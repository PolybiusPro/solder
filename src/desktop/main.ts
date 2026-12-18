// SPDX-License-Identifier: GPL-3.0-or-later
// Runs in Fluxer's main process, before Fluxer's own code.

import { join } from "node:path";
import { app, protocol, session } from "electron";

import { serveGames } from "./games.ts";
import { relaxHandler } from "./policy.ts";

const preload = { type: "frame", filePath: join(import.meta.dirname, "preload.cjs") } as const;

// Chromium on Linux has no speech without this.
app.commandLine?.appendSwitch("enable-speech-dispatcher");

const handle = protocol.handle.bind(protocol);
protocol.handle = (scheme, handler) => handle(scheme, scheme === "fluxer-app" ? serveGames(relaxHandler(handler)) : handler);

app.on("session-created", created => void created.registerPreloadScript(preload));
void app.whenReady().then(() => session.defaultSession.registerPreloadScript(preload));
