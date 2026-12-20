// SPDX-License-Identifier: GPL-3.0-or-later
// What launchers and desktops other than Steam write down about the games they install.

import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

export const read = (path: string) => readFile(path, "utf8").catch(() => "");
export const list = (path: string) => readdir(path).catch(() => [] as string[]);

/** Filed under games, but only there to start or manage them. */
export const LAUNCHER =
    /\b(steam|lutris|heroic|bottles|itch|riot[ _]client|battle\.net|ubisoft connect|ea app|origin|gog galaxy)\b|launcher|multimc|minecraft|protonup|protontricks|goverlay/i;

async function json(path: string): Promise<any> {
    try {
        return JSON.parse(await read(path));
    } catch {
        return undefined;
    }
}

const items = (value: unknown): any[] => (Array.isArray(value) ? value.filter(Boolean) : []);

export interface HeroicGame {
    id: string;
    name: string;
    /** Missing when the game is not installed. */
    folder?: string;
}

/** Every game in Heroic's libraries: Epic, GOG, Amazon and the ones added by hand. */
export async function heroicGames(config: string): Promise<HeroicGame[]> {
    const cache = join(config, "store_cache");
    const files = (await list(cache)).filter(name => name.endsWith("_library.json")).map(name => join(cache, name));
    const libraries = await Promise.all([...files, join(config, "sideload_apps", "library.json")].map(json));
    // GOG's folders are kept apart from its titles.
    const gog = await json(join(config, "gog_store", "installed.json"));
    const folders = new Map(items(gog?.installed).map(game => [game.appName, game.install_path]));
    return libraries
        .flatMap(library => items(library?.library ?? library?.games))
        .filter(game => typeof game.app_name === "string" && typeof game.title === "string")
        .map(game => ({ id: game.app_name, name: game.title, folder: game.install?.install_path ?? folders.get(game.app_name) }));
}

/** The name of the itch.io game that a program belongs to, from the receipt itch leaves in its folder. */
export async function itchGame(program: string): Promise<string | undefined> {
    const folder = /^.*[\\/]itch[\\/]apps[\\/][^\\/]+(?=[\\/])/i.exec(program)?.[0];
    if (!folder) return;
    try {
        const { game } = JSON.parse(String(await promisify(gunzip)(await readFile(join(folder, ".itch", "receipt.json.gz")))));
        return (game.classification ?? "game") === "game" ? game.title : undefined;
    } catch {
        return undefined;
    }
}

/** Games from Epic's own launcher. */
export async function epicGames(manifests: string): Promise<{ name: string; folder: string }[]> {
    const files = (await list(manifests)).filter(name => name.endsWith(".item"));
    return (await Promise.all(files.map(name => json(join(manifests, name)))))
        .filter(game => game?.DisplayName && game.InstallLocation && items(game.AppCategories ?? ["games"]).includes("games"))
        .map(game => ({ name: game.DisplayName, folder: game.InstallLocation }));
}

/** Programs of any kind that were added to Steam by hand, by the id Steam gave them. */
export async function steamShortcuts(roots: string[]): Promise<Map<number, string>> {
    const found = new Map<number, string>();
    for (const root of roots) {
        for (const user of await list(join(root, "userdata"))) {
            const file = await readFile(join(root, "userdata", user, "config", "shortcuts.vdf")).catch(() => Buffer.alloc(0));
            // Binary, so one character per byte until the names are cut out.
            for (const [, id, name] of file.toString("latin1").matchAll(/\x02appid\0([^]{4})\x01appname\0([^\0]*)\0/gi)) {
                const title = Buffer.from(name, "latin1").toString();
                if (title && !LAUNCHER.test(title)) found.set(Buffer.from(id, "latin1").readUInt32LE(), title);
            }
        }
    }
    return found;
}

export interface DesktopGames {
    /** By the name of the .desktop file, which is also how the desktop and Flatpak label processes. */
    ids: Map<string, string>;
    /** By the program it starts: a full path, or a bare name to be found in PATH. */
    programs: Map<string, string>;
}

/** Programs that start many things, so seeing one says nothing about which. */
const CARRIER = /^(env|sh|bash|java|python[\d.]*|wine.*|mono|love|electron\d*|flatpak|snap|xdg-open|gamemoderun|steam.*|lutris|heroic)$/;

/** Menu entries that are games. */
export async function desktopGames(folders: string[]): Promise<DesktopGames> {
    const ids = new Map<string, string>();
    const programs = new Map<string, string>();
    const entry = async (folder: string, file: string) => {
        const [main] = (await read(join(folder, file))).split(/\n(?=\[Desktop Action )/);
        const field = (key: string) => new RegExp(`^${key}\\s*=\\s*(.*?)\\s*$`, "m").exec(main)?.[1] ?? "";
        const kinds = field("Categories").split(";");
        if (!kinds.includes("Game") || kinds.some(kind => /^(PackageManager|Settings|Utility|Development|System)$/.test(kind))) return;
        const id = basename(file, ".desktop");
        const name = field("Name");
        const command = field("Exec");
        // Menu entries made by a launcher start that launcher, and it starts the game.
        if (!name || LAUNCHER.test(`${id}\n${name}\n${command}`)) return;
        ids.set(id, name);
        const program = /^"([^"]+)"|^(\S+)/.exec(command);
        const path = program?.[1] ?? program?.[2];
        if (path && !CARRIER.test(basename(path))) programs.set(path, name);
    };
    for (const folder of folders) {
        await Promise.all((await list(folder)).filter(name => name.endsWith(".desktop")).map(file => entry(folder, file)));
    }
    return { ids, programs };
}

/** The menu entry a process was started from, out of the name systemd gives its group: app-[launcher-]ID[-random].scope */
export function desktopId(cgroup: string): string | undefined {
    const [, name, kind] = /\/app-([^/\n]+)\.(scope|service)\s*$/m.exec(cgroup) ?? [];
    if (!name) return;
    const parts = name.replace(/@.*$/, "").split("-");
    if (kind === "scope" && parts.length > 1) parts.pop();
    return parts.at(-1)!.replace(/\\x([\da-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}
