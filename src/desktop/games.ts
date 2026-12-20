// SPDX-License-Identifier: GPL-3.0-or-later
// Finds running games on Linux from /proc and what launchers and the desktop know. Runs in the main process.

import { readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { desktopGames, desktopId, heroicGames, itchGame, list, read, steamShortcuts } from "./launchers.ts";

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
const HEROIC = [".config/heroic", ".var/app/com.heroicgameslauncher.hgl/config/heroic"];
/** Where menu entries are, for this user and then for everyone. */
const MENU = [".local/share", ".local/share/flatpak/exports/share"];
const SHARED = [...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"), "/var/lib/flatpak/exports/share"];
/** Steam's own programs. They pass on whatever environment Steam was started with. */
const STEAM_CLIENT = /\/ubuntu12_(32|64)\//;
/** Steam's own tools install beside the games. */
export const TOOLS = /^(proton|steamlinuxruntime|steamworks shared)/;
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

/** What a process is really running: wine, python and shells are only carriers. */
function program(exe: string, args: string[]): string {
    const name = basename(exe);
    const carried = WINE.test(name) ? args[0] : /^(python[\d.]*|bash|dash|sh)$/.test(name) ? args[1] : undefined;
    return (carried || exe).replaceAll("\\", "/");
}

/** What is installed, read when first needed and once per search. */
function library(home: string, shared: string[]) {
    const once = <T>(load: () => Promise<T>) => {
        let value: Promise<T> | undefined;
        return () => (value ??= load());
    };
    const at = (paths: string[]) => paths.map(path => join(home, path));
    return {
        steam: once(() => steamApps(at(STEAM))),
        shortcuts: once(() => steamShortcuts(at(STEAM))),
        heroic: once(async () => new Map((await Promise.all(at(HEROIC).map(heroicGames))).flat().map(game => [game.id, game.name]))),
        menu: once(() => desktopGames([...shared, ...at(MENU)].map(path => join(path, "applications")))),
    };
}

type Library = ReturnType<typeof library>;

/** Games that Steam did not install. Launchers leave their mark in the environment, under Wine too. */
async function elsewhere(folder: string, path: string, variable: (name: string) => string | undefined, installed: Library) {
    const heroic = variable("HEROIC_APP_NAME");
    if (heroic) return (await installed.heroic()).get(heroic);
    if (variable("LUTRIS_GAME_UUID")) return variable("GAME_NAME");
    // A game added to Steam by hand has its id in the upper half of this one.
    const id = variable("SteamGameId");
    const shortcut = id && /^\d+$/.test(id) ? Number(BigInt(id) >> 32n) : 0;
    const name = (shortcut && (await installed.shortcuts()).get(shortcut)) || (await itchGame(path.replace(/^z:/i, "")));
    if (name) return name;
    const { ids, programs } = await installed.menu();
    return ids.get(desktopId(await read(join(folder, "cgroup"))) ?? "") ?? programs.get(path) ?? programs.get(basename(path));
}

async function identify(folder: string, rules: Rules, installed: Library): Promise<string | undefined> {
    // Unreadable for other users' processes, which are not ours to report.
    const exe = await readlink(join(folder, "exe")).catch(() => "");
    if (!exe) return;
    const args = (await read(join(folder, "cmdline"))).split("\0");
    const path = program(exe, args);
    const ruled = rules.get(basename(path).toLowerCase());
    if (ruled) return ruled;
    if (basename(path) === "java" && MINECRAFT.test(args.join(" "))) return "Minecraft";

    const wine = WINE.test(basename(exe));
    const steam = /\/steamapps\/common\/([^/]+)\//i.exec(path)?.[1].toLowerCase();
    if (steam && TOOLS.test(steam)) return;
    // Wine's own programs can outlive the game.
    if ((wine && HELPERS.test(path)) || basename(exe) === "wineserver" || STEAM_CLIENT.test(path)) return;

    let candidates: App[] = [];
    if (steam) {
        candidates = (await installed.steam()).get(steam) ?? [];
        if (candidates.length < 2) return candidates[0]?.name;
    } else if (wine) {
        // Launchers may start a game by a relative path, which names no folder.
        candidates = [...(await installed.steam()).values()].flat();
    }
    const environ = (await read(join(folder, "environ"))).split("\0");
    const variable = (name: string) => environ.find(entry => entry.startsWith(`${name}=`))?.slice(name.length + 1);
    const app = candidates.find(({ id }) => id === variable("SteamAppId"))?.name;
    return app ?? (steam ? undefined : elsewhere(folder, path, variable, installed));
}

/** Running games, the latest started first. */
export async function findGames(rules: Rules, { proc = "/proc", home = homedir(), shared = SHARED } = {}): Promise<Game[]> {
    const installed = library(home, shared);
    const found = new Map<string, number>();
    const pids = (await list(proc)).filter(name => /^\d+$/.test(name));
    await Promise.all(
        pids.map(async pid => {
            const folder = join(proc, pid);
            const name = await identify(folder, rules, installed);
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
