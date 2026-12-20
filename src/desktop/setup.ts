// SPDX-License-Identifier: GPL-3.0-or-later
// What the Windows installer does to Fluxer, apart from the system calls it needs (see installer.ts).

import { existsSync } from "node:fs";
import { join } from "node:path";

import { type Files, removeFiles, writeFiles } from "./files.ts";
import { install, status, uninstall } from "./install.ts";
import type { FluxerProcess } from "./windows.ts";

export interface Machine {
    /** Fluxer's app folder. */
    dir: string;
    /** Where Solder's files go. The patched Fluxer loads them from there. */
    home: string;
    files: Files;
    processes(): FluxerProcess[];
    stop(pids: number[], force: boolean): void;
    start(): void;
    wait(ms: number): Promise<void>;
    say(text: string): void;
}

/** Looks, about a second apart, before Fluxer is ended and before an update is given up on. */
const PATIENCE = 10;
const LIMIT = 180;

/** Closes Fluxer and waits for the update it may apply on closing, which replaces the folder to patch. */
async function close(machine: Machine, open: number[]): Promise<void> {
    if (open.length) machine.stop(open, false);
    let forced = false;
    let told = false;
    for (let look = 0; look < LIMIT; look++) {
        const found = machine.processes();
        if (!found.length) return;
        // The updater also runs Fluxer, so only those that were open before are ended.
        const left = found.filter(({ pid }) => open.includes(pid)).map(({ pid }) => pid);
        const updating = found.some(({ updater }) => updater);
        if (updating && !told) {
            machine.say("Fluxer is updating itself first. This can take a minute.");
            told = true;
        }
        if (look >= PATIENCE && !forced && left.length && !updating) {
            machine.stop(left, true);
            forced = true;
        }
        await machine.wait(1000);
    }
    throw new Error("Fluxer is still running or updating. Try again in a few minutes.");
}

export type Change = "install" | "uninstall";

/** Fluxer's own processes, without its updater. */
export const openIn = (machine: Machine): number[] => machine.processes().filter(({ updater }) => !updater).map(({ pid }) => pid);

/** Closes Fluxer if it is open, makes the change and opens it again. Resolves to what to say. */
export async function change(machine: Machine, what: Change): Promise<string> {
    const { dir, home, files, say } = machine;
    const open = openIn(machine);
    say(open.length ? "Closing Fluxer..." : "Working...");
    await close(machine, open);
    try {
        if (what === "uninstall") {
            uninstall(dir);
            removeFiles(home, files);
        } else {
            writeFiles(home, files);
            install(dir, join(home, "main.mjs"));
        }
    } finally {
        if (open.length) machine.start();
    }
    const next = open.length ? "Fluxer is starting again." : "Start Fluxer as usual.";
    return what === "uninstall" ? `Solder is removed. ${next}` : `Solder is installed. ${next} Its plugins are under Settings -> Solder.`;
}

/** For the command line, which leaves closing Fluxer to the user. */
export async function setup(machine: Machine, command: string): Promise<void> {
    const { dir, say } = machine;
    if (!existsSync(join(dir, "resources"))) {
        throw new Error(`Fluxer was not found in ${dir}. Install it from https://fluxer.app/download and run this again.`);
    }
    if (command === "status") return say(`${dir} is ${status(dir)}.`);
    if (command !== "install" && command !== "uninstall") {
        throw new Error("usage: SolderInstaller [status|install|uninstall] [fluxer folder]");
    }
    if (openIn(machine).length) throw new Error("Fluxer is running. Quit it from the tray first.");
    say(await change(machine, command));
}
