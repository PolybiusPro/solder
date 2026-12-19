// SPDX-License-Identifier: GPL-3.0-or-later
// Solder's own files, which the installers carry inside and put in a folder of the user's.

import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Files = Record<string, string>;

export function writeFiles(home: string, files: Files): void {
    mkdirSync(home, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(home, name), text);
}

/** Leaves the folder if anything else is in it. */
export function removeFiles(home: string, files: Files): void {
    for (const name of Object.keys(files)) rmSync(join(home, name), { force: true });
    if (existsSync(home) && !readdirSync(home).length) rmdirSync(home);
}
