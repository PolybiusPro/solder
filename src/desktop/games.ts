// SPDX-License-Identifier: GPL-3.0-or-later
// Finds running games on Linux from /proc and Steam's own manifests. Runs in the main process.

import { readdir, readFile, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export interface Game {
    name: string;
    /** Clock ticks since boot, for putting the latest first. */
    started: number;
}

interface App {
    id: string;
    name: string;
}

export type Rules = Map<string, string>;
type Handler = (request: Request) => Response | Promise<Response>;

const PATH = "/solder/games";
const STEAM = [".steam/steam", ".local/share/Steam", ".var/app/com.valvesoftware.Steam/.local/share/Steam"];
/** Steam's own tools install beside the games. */
const TOOLS = /^(proton|steamlinuxruntime|steamworks shared)/;
const WINE = /^wine(64)?(-preloader)?$/;
/** Programs Wine and Proton run beside every game. */
const HELPERS = /^(\/\/\?\/|[a-z]:\/windows\/)/i;
export const MINECRAFT = /net\.minecraft\.client\.main\.Main|org\.prismlauncher\.EntryPoint/;

/** One per line: "program => name". */
export function parseRules(text: string): Rules {
    const rules: Rules = new Map();
    for (const line of text.split("\n")) {
        const [program, name] = line.split("=>").map(part => part.trim());
        if (program && name) rules.set(program.toLowerCase(), name);
    }
    return rules;
}

const read = (path: string) => readFile(path, "utf8").catch(() => "");
const list = (path: string) => readdir(path).catch(() => [] as string[]);
const field = (text: string, key: string) => new RegExp(`"${key}"\\s+"([^"]*)"`, "i").exec(text)?.[1] ?? "";

/** Installed Steam apps by lower-case install folder. */
export async function steamApps(roots: string[]): Promise<Map<string, App[]>> {
    const libraries = new Set<string>();
    for (const steam of roots) {
        libraries.add(steam);
        const text = await read(join(steam, "steamapps/libraryfolders.vdf"));
        for (const [, path] of text.matchAll(/"path"\s+"([^"]+)"/g)) libraries.add(path.replaceAll("\\\\", "\\"));
    }
    const apps = new Map<string, App[]>();
    for (const library of libraries) {
        const folder = join(library, "steamapps");
        for (const file of await list(folder)) {
            if (!/^appmanifest_\d+\.acf$/.test(file)) continue;
            const text = await read(join(folder, file));
            const app = { id: field(text, "appid"), name: field(text, "name") };
            const key = field(text, "installdir").toLowerCase();
            const known = apps.get(key) ?? [];
            // ~/.steam/steam is usually a link to another entry, so apps repeat.
            if (app.name && !known.some(other => other.id === app.id)) apps.set(key, [...known, app]);
        }
    }
    return apps;
}

/** What a process is really running: wine and python are only carriers. */
function program(exe: string, args: string[]): string {
    const name = basename(exe);
    const carried = WINE.test(name) ? args[0] : /^python[\d.]*$/.test(name) ? args[1] : undefined;
    return (carried || exe).replaceAll("\\", "/");
}

async function identify(folder: string, rules: Rules, apps: () => Promise<Map<string, App[]>>): Promise<string | undefined> {
    // Unreadable for other users' processes, which are not ours to report.
    const exe = await readlink(join(folder, "exe")).catch(() => "");
    if (!exe) return;
    const args = (await read(join(folder, "cmdline"))).split("\0");
    const path = program(exe, args);
    const ruled = rules.get(basename(path).toLowerCase());
    if (ruled) return ruled;
    if (basename(path) === "java" && MINECRAFT.test(args.join(" "))) return "Minecraft";

    const installed = /\/steamapps\/common\/([^/]+)\//i.exec(path)?.[1].toLowerCase();
    let candidates: App[];
    if (installed) {
        if (TOOLS.test(installed)) return;
        candidates = (await apps()).get(installed) ?? [];
        if (candidates.length < 2) return candidates[0]?.name;
    } else {
        // Launchers may start a game by a relative path, which names no folder.
        if (!WINE.test(basename(exe)) || HELPERS.test(path)) return;
        candidates = [...(await apps()).values()].flat();
    }
    const id = /(?:^|\0)SteamAppId=(\d+)/.exec(await read(join(folder, "environ")))?.[1];
    return candidates.find(app => app.id === id)?.name;
}

/** Running games, the latest started first. */
export async function findGames(rules: Rules, { proc = "/proc", home = homedir() } = {}): Promise<Game[]> {
    let apps: Promise<Map<string, App[]>> | undefined;
    const found = new Map<string, number>();
    const pids = (await list(proc)).filter(name => /^\d+$/.test(name));
    await Promise.all(
        pids.map(async pid => {
            const folder = join(proc, pid);
            const name = await identify(folder, rules, () => (apps ??= steamApps(STEAM.map(path => join(home, path)))));
            if (!name) return;
            // The program name in stat may hold spaces and brackets, so count from after it.
            const stat = await read(join(folder, "stat"));
            const started = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]) || 0;
            found.set(name, Math.min(started, found.get(name) ?? Infinity));
        }),
    );
    return [...found].map(([name, started]) => ({ name, started })).sort((a, b) => b.started - a.started);
}

/** Answers Solder's own address on Fluxer's scheme and leaves the rest to Fluxer. */
export function serveGames(handler: Handler, find: (rules: Rules) => Promise<Game[]> = findGames): Handler {
    return async request => {
        const url = new URL(request.url);
        if (url.pathname !== PATH) return handler(request);
        const games = await find(parseRules(url.searchParams.get("rules") ?? ""));
        return Response.json(games, { headers: { "cache-control": "no-store" } });
    };
}
