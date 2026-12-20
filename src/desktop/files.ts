// SPDX-License-Identifier: GPL-3.0-or-later
// Solder's own files, in a folder of the user's. The installers carry them inside. An update waits
// in a folder beside them until Fluxer quits, as Fluxer reads the preload again on every reload.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Files = Record<string, string>;

/** Where in the folder an update waits. */
export const WAITING = "update";
/** Renamed once complete, so that an update cut off halfway is never used. */
const PARTIAL = "update.new";
const VERSION = "version";

function forgetUpdate(home: string): void {
    for (const name of [WAITING, PARTIAL]) rmSync(join(home, name), { recursive: true, force: true });
}

export function writeFiles(home: string, files: Files): void {
    mkdirSync(home, { recursive: true });
    // It may be older than what is installed now.
    forgetUpdate(home);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(home, name), text);
}

/** Leaves the folder if anything else is in it. */
export function removeFiles(home: string, files: Files): void {
    forgetUpdate(home);
    for (const name of Object.keys(files)) rmSync(join(home, name), { force: true });
    if (existsSync(home) && !readdirSync(home).length) rmdirSync(home);
}

/** Keeps an update for swap(). */
export function stage(home: string, version: string, files: Files): void {
    forgetUpdate(home);
    const partial = join(home, PARTIAL);
    mkdirSync(partial);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(partial, name), text);
    writeFileSync(join(partial, VERSION), version);
    renameSync(partial, join(home, WAITING));
}

/** The version that waits, if any. */
export function waiting(home: string): string | undefined {
    try {
        return readFileSync(join(home, WAITING, VERSION), "utf8");
    } catch {
        return undefined;
    }
}

/** Puts the waiting update in place. One that fails halfway is finished by the next call. */
export function swap(home: string): void {
    if (waiting(home) === undefined) return;
    const from = join(home, WAITING);
    // main.mjs last, as it is what finishes a swap that was cut off.
    for (const name of readdirSync(from).sort().reverse()) {
        if (name !== VERSION) renameSync(join(from, name), join(home, name));
    }
    rmSync(from, { recursive: true });
}
