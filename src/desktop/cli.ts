// SPDX-License-Identifier: GPL-3.0-or-later

import { readdirSync, readlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { install, status, uninstall } from "./install.ts";

const [command = "status", dir = "/usr/lib/fluxer"] = process.argv.slice(2);

// Swapping the archive under a running app breaks its later imports.
function running(): boolean {
    const binary = join(resolve(dir), "fluxer");
    return readdirSync("/proc").some(pid => {
        try {
            return readlinkSync(`/proc/${pid}/exe`) === binary;
        } catch {
            return false;
        }
    });
}

try {
    if (command === "status") {
        console.log(status(dir));
    } else if (command === "install" || command === "uninstall") {
        if (running()) throw new Error("Fluxer is running. Quit it from the tray first.");
        if (command === "install") install(dir, join(import.meta.dirname, "main.mjs"));
        else uninstall(dir);
        console.log(`${command} done: ${dir} is now ${status(dir)}.`);
    } else {
        throw new Error("usage: solder [status|install|uninstall] [fluxer folder]");
    }
} catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    console.error(
        code === "EACCES" || code === "EPERM"
            ? `Needs root: sudo "${process.execPath}" "${process.argv[1]}" ${command}`
            : message,
    );
    process.exitCode = 1;
}
