// SPDX-License-Identifier: GPL-3.0-or-later
// What the Linux installer does as the user, apart from the system calls it needs (see linuxInstaller.ts).

import { join } from "node:path";

import { type Files, removeFiles, writeFiles } from "./files.ts";
import { install, status, uninstall } from "./install.ts";

export interface LinuxMachine {
    uid: number;
    /** Fluxer's app folder, if there is one. */
    dir: string | undefined;
    flatpak: boolean;
    /** Where Solder's files go. The patched Fluxer loads them from there. */
    home: string;
    files: Files;
    writable(dir: string): boolean;
    running(dir: string): boolean;
    serviceInstalled(): boolean;
    /** Runs this installer again as root. */
    asRoot(...args: string[]): void;
    say(text: string): void;
}

export function linuxSetup(machine: LinuxMachine, command = "install"): void {
    const { dir, home, files, say } = machine;
    if (!["status", "install", "uninstall"].includes(command)) {
        throw new Error("usage: [status|install|uninstall] [fluxer folder]");
    }
    if (machine.uid === 0) throw new Error("Run this as yourself, not as root. It asks for root when it needs it.");

    if (!dir) {
        if (command === "uninstall") {
            if (machine.serviceInstalled()) machine.asRoot("uninstall");
            removeFiles(home, files);
            return say("Fluxer was not found. Solder's own files are removed.");
        }
        throw new Error(
            machine.flatpak
                ? "Only the Flatpak of Fluxer was found, and its sandbox keeps Solder out. Install Fluxer from its package repository instead: https://fluxer.app/download/linux"
                : "Fluxer was not found. If it is somewhere unusual, give its folder after the command. The AppImage cannot be patched.",
        );
    }
    if (command === "status") return say(`${dir} is ${status(dir)}.`);
    if (machine.running(dir)) throw new Error("Fluxer is running. Quit it from the tray first.");

    const direct = machine.writable(dir);
    if (command === "uninstall") {
        if (direct) uninstall(dir);
        if (!direct || machine.serviceInstalled()) machine.asRoot("uninstall", ...(direct ? [] : [dir]));
        removeFiles(home, files);
        return say("Solder is removed. Start Fluxer as usual.");
    }
    writeFiles(home, files);
    const main = join(home, "main.mjs");
    if (direct) {
        install(dir, main);
        say("Run this again whenever Fluxer is updated, as an update removes Solder.");
    } else {
        say(`Root is needed to change ${dir}.`);
        machine.asRoot("install", dir, main);
    }
    say("Solder is installed. Start Fluxer as usual. Its plugins are under Settings -> Solder.");
}
