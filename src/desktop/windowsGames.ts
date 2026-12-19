// SPDX-License-Identifier: GPL-3.0-or-later
// Finds running games on Windows, from Steam's registry key and the list of programs.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { type Game, MINECRAFT, type Rules, steamApps } from "./games.ts";
import { POWERSHELL } from "./windows.ts";

type Run = (program: string, args: string[]) => Promise<string>;

const STEAM_KEY = "HKCU\\Software\\Valve\\Steam";
const BEDROCK = "minecraft.windows.exe";

const run: Run = async (program, args) => (await promisify(execFile)(program, args, { windowsHide: true, maxBuffer: 1 << 24 })).stdout;

export function createWindowsFinder(ask: Run = run, now: () => number = Date.now): (rules: Rules) => Promise<Game[]> {
    /** Whether each Java process is Minecraft. Reading a command line is slow, so once per process. */
    let java = new Map<string, boolean>();
    /** When each running game was first seen. */
    let seen = new Map<string, number>();

    async function steamGame(): Promise<string | undefined> {
        const key = await ask("reg", ["query", STEAM_KEY]).catch(() => "");
        const id = Number(/RunningAppID\s+REG_DWORD\s+(\w+)/.exec(key)?.[1] ?? 0);
        const folder = /SteamPath\s+REG_SZ\s+(.+?)\s*$/m.exec(key)?.[1];
        if (!id || !folder) return;
        return [...(await steamApps([folder])).values()].flat().find(app => app.id === String(id))?.name;
    }

    async function isMinecraft(pid: string): Promise<boolean> {
        const query = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`;
        return MINECRAFT.test(await ask(POWERSHELL, ["-NoProfile", "-Command", query]).catch(() => ""));
    }

    return async rules => {
        const list = await ask("tasklist", ["/fo", "csv", "/nh"]).catch(() => "");
        const programs = [...list.matchAll(/^"([^"]+)","(\d+)"/gm)].map(([, name, pid]) => ({ name: name.toLowerCase(), pid }));

        const names = new Set<string>();
        const checked = new Map<string, boolean>();
        for (const { name, pid } of programs) {
            const ruled = rules.get(name);
            if (ruled) names.add(ruled);
            else if (name === BEDROCK) names.add("Minecraft");
            else if (name === "javaw.exe" || name === "java.exe") {
                checked.set(pid, java.get(pid) ?? (await isMinecraft(pid)));
                if (checked.get(pid)) names.add("Minecraft");
            }
        }
        java = checked;
        // Steam leaves the id behind if it crashes.
        if (programs.some(({ name }) => name === "steam.exe")) {
            const name = await steamGame();
            if (name) names.add(name);
        }

        const time = now();
        seen = new Map([...names].map(name => [name, seen.get(name) ?? time]));
        return [...seen].map(([name, started]) => ({ name, started })).sort((a, b) => b.started - a.started);
    };
}
