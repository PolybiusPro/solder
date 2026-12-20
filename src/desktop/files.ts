// SPDX-License-Identifier: GPL-3.0-or-later
// Solder's own files, in a folder of the user's. The installers carry them inside. An update waits
// in a folder beside them until Fluxer quits, as Fluxer reads the preload again on every reload.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Files = Record<string, string>;

/** Where in the folder an update waits. */
export const WAITING = "update";
/** Renamed once complete, so that an update cut off halfway is never used. */
const PARTIAL = "update.new";
const MANIFEST = "version";

interface Manifest {
    version: string;
    digests: Record<string, string>;
}

/** In the form that GitHub gives. */
export const digest = (data: string | Buffer): string => `sha256:${createHash("sha256").update(data).digest("hex")}`;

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

/** Keeps an update for swap(). One that waits already is only given up once this is written. */
export function stage(home: string, version: string, files: Files): void {
    const partial = join(home, PARTIAL);
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(partial, name), text);
    const digests = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, digest(text)]));
    writeFileSync(join(partial, MANIFEST), JSON.stringify({ version, digests } satisfies Manifest));
    rmSync(join(home, WAITING), { recursive: true, force: true });
    renameSync(partial, join(home, WAITING));
}

/** The version that waits, if any. One that was damaged, as by a power cut, does not count. */
export function waiting(home: string): string | undefined {
    try {
        const from = join(home, WAITING);
        const { version, digests }: Manifest = JSON.parse(readFileSync(join(from, MANIFEST), "utf8"));
        const whole = Object.entries(digests).every(([name, expected]) => {
            // Already in place if a swap was cut off.
            const path = [from, home].map(folder => join(folder, name)).find(existsSync);
            return path !== undefined && digest(readFileSync(path)) === expected;
        });
        return whole ? version : undefined;
    } catch {
        return undefined;
    }
}

/** Puts the waiting update in place. One that fails halfway is finished by the next call. */
export function swap(home: string): void {
    if (waiting(home) === undefined) return;
    const from = join(home, WAITING);
    const left = readdirSync(from).filter(name => name !== MANIFEST);
    // main.mjs last, as it is what finishes a swap that was cut off.
    for (const name of left.sort().reverse()) renameSync(join(from, name), join(home, name));
    rmSync(from, { recursive: true });
}
