// SPDX-License-Identifier: GPL-3.0-or-later
// On Windows Fluxer updates itself with Velopack, which replaces the whole app folder after Fluxer
// quits, and Solder's stub with it. Velopack can start the new version with arguments, so it is
// started as plain Node first, to patch itself with solder.mjs.

import { existsSync } from "node:fs";

interface Velopack {
    UpdateManager: { prototype: { waitExitThenApplyUpdate(update: any, silent?: boolean, restart?: boolean, args?: string[]): void } };
    VelopackApp: { prototype: { setAutoApplyOnStartup(on: boolean): unknown; run(): void } };
}

export function keepAfterUpdates({ UpdateManager, VelopackApp }: Velopack, solder: string, env = process.env): void {
    const manager = UpdateManager.prototype;
    const apply = manager.waitExitThenApplyUpdate;
    manager.waitExitThenApplyUpdate = function (update, silent = false, restart = true, args = []) {
        // Without the patcher nothing would start Fluxer again.
        if (!existsSync(solder)) return apply.call(this, update, silent, restart, args);
        // Passed on by the updater to what it starts.
        env.ELECTRON_RUN_AS_NODE = "1";
        try {
            apply.call(this, update, silent, true, [solder, "updated", ...(restart ? ["--start", ...args] : [])]);
        } finally {
            delete env.ELECTRON_RUN_AS_NODE;
        }
    };

    // At startup Velopack applies a waiting update by itself, past the function above. Fluxer
    // finds the update again on its next check and applies it on quitting.
    const app = VelopackApp.prototype;
    const run = app.run;
    app.run = function () {
        this.setAutoApplyOnStartup(false);
        run.call(this);
    };
}
