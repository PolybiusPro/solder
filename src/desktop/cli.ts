// SPDX-License-Identifier: GPL-3.0-or-later

import { spawn } from "node:child_process";
import { dirname, join } from "node:path";

import { install, status, uninstall } from "./install.ts";
import { running as runningOnLinux } from "./linux.ts";
import { repatch } from "./repatch.ts";
import { fluxerProcesses, WINDOWS, WINDOWS_FLUXER } from "./windows.ts";

// Fluxer's own Node may be running this, and it would look inside app.asar instead of at it.
(process as { noAsar?: boolean }).noAsar = true;

const DEFAULT = WINDOWS ? WINDOWS_FLUXER : "/usr/lib/fluxer";
const SOLDER = join(import.meta.dirname, "main.mjs");

const [command = "status", dir = DEFAULT] = process.argv.slice(2);

// Swapping the archive under a running app breaks its later imports.
const running = () => (WINDOWS ? fluxerProcesses(dir).length > 0 : runningOnLinux(dir));

/** Run by the updater with the new Fluxer as Node (see update.ts). Fluxer must start even if this fails. */
function updated([option, ...args]: string[]) {
    try {
        install(dirname(process.execPath), SOLDER);
    } finally {
        if (option === "--start") {
            const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
            spawn(process.execPath, args, { detached: true, stdio: "ignore", env }).unref();
        }
    }
}

try {
    if (command === "status") {
        console.log(status(dir));
    } else if (command === "install" || command === "uninstall") {
        if (running()) throw new Error("Fluxer is running. Quit it from the tray first.");
        if (command === "install") install(dir, SOLDER);
        else uninstall(dir);
        console.log(`${command} done: ${dir} is now ${status(dir)}.`);
    } else if (command === "updated") {
        updated(process.argv.slice(3));
    } else if (command === "repatch" && process.argv[4]) {
        // Run by the systemd service the Linux installer sets up (see service.ts).
        console.log(`${dir}: ${await repatch(dir, process.argv[4])}`);
    } else {
        throw new Error("usage: solder [status|install|uninstall] [fluxer folder]");
    }
} catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    console.error(
        !WINDOWS && (code === "EACCES" || code === "EPERM")
            ? `Needs root: sudo "${process.execPath}" "${process.argv[1]}" ${command}`
            : message,
    );
    process.exitCode = 1;
}
