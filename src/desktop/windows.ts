// SPDX-License-Identifier: GPL-3.0-or-later

import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const WINDOWS = process.platform === "win32";

// By its full path, as PATH may put another program first or leave it out.
export const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

export const WINDOWS_FLUXER = join(process.env.LOCALAPPDATA ?? "", "fluxer_desktop", "current");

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
