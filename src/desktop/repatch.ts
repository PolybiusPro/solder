// SPDX-License-Identifier: GPL-3.0-or-later
// Patches Fluxer again after the package manager updates it. Run as root by a systemd service.

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { install, status } from "./install.ts";
import { packagesChanging, running } from "./linux.ts";

const PAUSE_MS = 5000;

const real = { busy: packagesChanging, running, wait: (): Promise<unknown> => delay(PAUSE_MS) };

/** Waits for the update to finish and Fluxer to be closed, however long that takes. */
export async function repatch(dir: string, main: string, { busy, running, wait } = real): Promise<"patched" | "gone"> {
    const app = join(dir, "resources", "app.asar");
    let last: string | undefined;
    for (;;) {
        const file = statSync(app, { throwIfNoEntry: false });
        const now = file && `${file.ino} ${file.size} ${file.mtimeMs}`;
        if (file && status(dir) === "patched") return "patched";
        if (!busy()) {
            if (!file && !existsSync(join(dir, "fluxer"))) return "gone";
            // Unchanged for a whole pause, so it is complete.
            if (now && now === last && !running(dir)) {
                install(dir, main);
                return "patched";
            }
        }
        last = now;
        await wait();
    }
}
