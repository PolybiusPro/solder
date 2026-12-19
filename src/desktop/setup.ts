// SPDX-License-Identifier: GPL-3.0-or-later
// What the Windows installer does, apart from the system calls it needs (see installer.ts).

import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { install, status, uninstall } from "./install.ts";
import type { FluxerProcess } from "./windows.ts";

export interface Machine {
    /** Fluxer's app folder. */
    dir: string;
    /** Where Solder's files go. The patched Fluxer loads them from there. */
    home: string;
    files: Record<string, string>;
    processes(): FluxerProcess[];
    stop(pids: number[], force: boolean): void;
    start(): void;
    wait(ms: number): Promise<void>;
    /** The line typed, or undefined if the window was closed instead. */
    ask(text: string): Promise<string | undefined>;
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

function writeFiles({ home, files }: Machine) {
    mkdirSync(home, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(home, name), text);
}

function removeFiles({ home, files }: Machine) {
    for (const name of Object.keys(files)) rmSync(join(home, name), { force: true });
    if (existsSync(home) && !readdirSync(home).length) rmdirSync(home);
}

/** Returns whether it did what it was run for. Without a command it asks first. */
export async function setup(machine: Machine, command?: string): Promise<boolean> {
    const { dir, say } = machine;
    if (!existsSync(join(dir, "resources"))) {
        throw new Error(`Fluxer was not found in ${dir}. Install it from https://fluxer.app/download and run this again.`);
    }
    const patched = status(dir) === "patched";
    if (command === "status") {
        say(`${dir} is ${status(dir)}.`);
        return true;
    }
    if (command !== undefined && command !== "install" && command !== "uninstall") {
        throw new Error("usage: SolderInstaller [status|install|uninstall] [fluxer folder]");
    }

    const open = machine.processes().filter(({ updater }) => !updater).map(({ pid }) => pid);
    let remove = command === "uninstall";
    if (command === undefined) {
        if (open.length) say("Fluxer is open. It will be closed and opened again, so leave any call first.\n");
        const answer = await machine.ask(
            patched
                ? "Solder is installed. Press Enter to update it, or type remove and press Enter to take it out: "
                : "Press Enter to add Solder to Fluxer, or close this window to leave it as it is: ",
        );
        const choice = answer?.trim().toLowerCase();
        if (choice === "remove" && patched) remove = true;
        else if (choice !== "") {
            say("Nothing was changed.");
            return false;
        }
    } else if (open.length) {
        throw new Error("Fluxer is running. Quit it from the tray first.");
    }

    say(open.length ? "Closing Fluxer..." : "Working...");
    await close(machine, open);
    try {
        if (remove) {
            uninstall(dir);
            removeFiles(machine);
        } else {
            writeFiles(machine);
            install(dir, join(machine.home, "main.mjs"));
        }
    } finally {
        if (open.length) machine.start();
    }
    const next = open.length ? "Fluxer is starting again." : "Start Fluxer as usual.";
    say(remove ? `Solder is removed. ${next}` : `Solder is installed. ${next} Its plugins are under Settings -> Solder.`);
    return true;
}
