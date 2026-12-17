// SPDX-License-Identifier: GPL-3.0-or-later
// Swaps Fluxer's app.asar for a stub that loads Solder first, as Vencord's installer does.

import { existsSync, lstatSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { readAsarFile, writeAsar } from "./asar.ts";

const MARK = "// Solder stub";

function paths(dir: string) {
    const resources = join(dir, "resources");
    return {
        app: join(resources, "app.asar"),
        saved: join(resources, "_app.asar"),
        // Electron looks for unpacked files beside the archive, under the archive's name.
        unpacked: join(resources, "_app.asar.unpacked"),
        unpackedTarget: join(resources, "app.asar.unpacked"),
    };
}

export function status(dir: string): "patched" | "stock" {
    const { app } = paths(dir);
    let archive: Buffer;
    try {
        archive = readFileSync(app);
    } catch {
        throw new Error(`no Fluxer app.asar at ${app}`);
    }
    try {
        return readAsarFile(archive, "index.js").toString().startsWith(MARK) ? "patched" : "stock";
    } catch {
        return "stock";
    }
}

function stub(solderMain: string, originalMain: string): string {
    return `${MARK}. Remove with: solder uninstall
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app } from "electron";

const original = join(import.meta.dirname, "..", "_app.asar");
app.setAppPath(original);
try {
    await import(${JSON.stringify(pathToFileURL(solderMain).href)});
} catch (error) {
    // Fluxer must start even when Solder cannot.
    console.error("[Solder] not loaded:", error);
}
await import(pathToFileURL(join(original, ${JSON.stringify(originalMain)})).href);
`;
}

export function install(dir: string, solderMain: string): void {
    const { app, saved, unpacked, unpackedTarget } = paths(dir);
    const current = status(dir);
    const original = current === "patched" ? saved : app;
    const pkg = JSON.parse(readAsarFile(readFileSync(original), "package.json").toString());

    const next = `${app}.solder-new`;
    writeFileSync(next, writeAsar({
        "package.json": JSON.stringify({ ...pkg, main: "index.js" }),
        "index.js": stub(solderMain, pkg.main),
    }));
    // A stock app.asar beside an old saved one means the package was updated.
    if (current === "stock") renameSync(app, saved);
    renameSync(next, app);

    if (existsSync(unpackedTarget) && !lstatSync(unpacked, { throwIfNoEntry: false })) {
        symlinkSync("app.asar.unpacked", unpacked);
    }
}

export function uninstall(dir: string): void {
    const { app, saved, unpacked } = paths(dir);
    if (status(dir) === "patched") renameSync(saved, app);
    else rmSync(saved, { force: true });
    rmSync(unpacked, { force: true });
}
