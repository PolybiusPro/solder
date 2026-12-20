// SPDX-License-Identifier: GPL-3.0-or-later

import { execFile, execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

export const WINDOWS = process.platform === "win32";

// By its full path, as PATH may put another program first or leave it out.
export const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

export const WINDOWS_FLUXER = join(process.env.LOCALAPPDATA ?? "", "fluxer_desktop", "current");

/** The app folder meant by a path that was typed, pasted or chosen. */
export function fluxerFolder(path: string): string | undefined {
    // Explorer copies paths with quotes around them.
    const plain = path.trim().replace(/^"|"$/g, "");
    if (!isAbsolute(plain)) return;
    const folder = resolve(plain);
    const candidates = basename(folder).toLowerCase() === "fluxer.exe" ? [dirname(folder)] : [folder, join(folder, "current")];
    return candidates.find(dir => existsSync(join(dir, "Fluxer.exe")) && existsSync(join(dir, "resources", "app.asar")));
}

/** Where Fluxer runs from, then where the list of installed apps has it, a line each. */
async function knownToWindows(): Promise<string> {
    const query = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Get-Process -Name Fluxer | ForEach-Object Path
$uninstall = '\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
Get-ItemProperty ('HKCU:' + $uninstall), ('HKLM:' + $uninstall) | Where-Object DisplayName -eq 'Fluxer' | ForEach-Object InstallLocation`;
    return (await promisify(execFile)(POWERSHELL, ["-NoProfile", "-Command", query], { windowsHide: true })).stdout;
}

export async function findWindowsFluxer(usual = WINDOWS_FLUXER, ask = knownToWindows): Promise<string | undefined> {
    const found = fluxerFolder(usual);
    if (found) return found;
    const known = await ask().catch(() => "");
    return known.split(/\r?\n/).map(fluxerFolder).find(Boolean);
}

export interface FluxerProcess {
    pid: number;
    /** Fluxer's updater, which replaces the app folder. */
    updater: boolean;
}

/** Short and long forms of a path differ, so paths are compared as the system resolves them. */
function real(path: string): string {
    try {
        return realpathSync.native(path).toLowerCase();
    } catch {
        return "";
    }
}

/** Fluxer running from this folder, and its updater. Leaves out this process, which may be Fluxer as Node. */
export function fluxerProcesses(dir: string): FluxerProcess[] {
    const app = real(join(resolve(dir), "Fluxer.exe"));
    const updater = real(join(dirname(resolve(dir)), "Update.exe"));
    // Asking for them by name would fail whenever one of the two is not running.
    const query = 'Get-Process | Where-Object Name -in Fluxer, Update | ForEach-Object { "$($_.Id) $($_.Path)" }';
    return execFileSync(POWERSHELL, ["-NoProfile", "-Command", query], { encoding: "utf8", windowsHide: true })
        .split(/\r?\n/)
        .flatMap(line => {
            const [, id, path] = /^(\d+) (.+)$/.exec(line) ?? [];
            const binary = path ? real(path) : "";
            if (!binary || (binary !== app && binary !== updater) || Number(id) === process.pid) return [];
            return [{ pid: Number(id), updater: binary === updater }];
        });
}
