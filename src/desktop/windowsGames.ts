// SPDX-License-Identifier: GPL-3.0-or-later
// Finds running games on Windows, from the list of programs, what launchers have installed, and
// the games that Windows itself has recognised.

import { execFile } from "node:child_process";
import { join, win32 } from "node:path";
import { promisify } from "node:util";

import { type Game, MINECRAFT, type Rules, steamApps, TOOLS } from "./games.ts";
import { epicGames, heroicGames, itchGame, LAUNCHER } from "./launchers.ts";
import { POWERSHELL } from "./windows.ts";

type Run = (program: string, args: string[]) => Promise<string>;

interface Steam {
    apps: Awaited<ReturnType<typeof steamApps>>;
    named: string | undefined;
}

interface Survey {
    /** Windows gives no path for programs run as administrator and for some anti-cheats. */
    running: { id: number; path: string | null; line: string | null }[];
    installed: { name: string | null; folder: string; remove: string | null; maker: string | null }[];
    /** Games that the Game Bar has seen, from any source. */
    seen: { path: string; title: string | null }[];
}

const STEAM_KEY = "HKCU\\Software\\Valve\\Steam";
const SEEN_KEY = "HKCU\\System\\GameConfigStore\\Children";
const BEDROCK = "minecraft.windows.exe";
const JAVA = /^javaw?\.exe$/;
/** How the launchers that list their games among Windows' installed apps remove them. */
const REMOVER = /Battle\.net|RiotClientServices|uplay:|EAInstaller|Rockstar Games\\Launcher/i;
/** Programs beside a game which can run without it. */
const SIDE = /crash|unins|setup|update|launcher|helper|redist|service/i;
/** Product names and folders that say how a game was made, not what it is. */
const VAGUE_TITLE = /^(unreal engine|bootstrappackagedgame|unity( player)?|godot engine|electron|nw\.?js|game|.*microsoft.*windows.*)?$/i;
const VAGUE_FOLDER = /^(bin|binaries|win(32|64|gdk)|x(64|86)|game|content|release|retail|shipping|build|client|app|system)$/i;

// Single quotes only: double ones are lost on the way to PowerShell.
const SURVEY = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$uninstall = 'Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
@{
    running = @(Get-CimInstance Win32_Process | ForEach-Object { @{ id = $_.ProcessId; path = $_.ExecutablePath; line = $(if ($_.Name -like 'java*') { $_.CommandLine }) } })
    installed = @(Get-ItemProperty ('HKLM:\\SOFTWARE\\' + $uninstall), ('HKLM:\\SOFTWARE\\WOW6432Node\\' + $uninstall), ('HKCU:\\SOFTWARE\\' + $uninstall) | Where-Object InstallLocation | ForEach-Object { @{ name = $_.DisplayName; folder = $_.InstallLocation; remove = $_.UninstallString; maker = $_.Publisher } })
    seen = @(Get-ItemProperty 'HKCU:\\System\\GameConfigStore\\Children\\*' | Where-Object MatchedExeFullPath | ForEach-Object { @{ path = $_.MatchedExeFullPath; title = (Get-Item -LiteralPath $_.MatchedExeFullPath).VersionInfo.ProductName } })
} | ConvertTo-Json -Depth 4 -Compress`;

const run: Run = async (program, args) => (await promisify(execFile)(program, args, { windowsHide: true, maxBuffer: 1 << 24 })).stdout;

/** For comparing: some launchers write forward slashes, quotes or a last backslash. */
const plain = (path: string) => path.replaceAll("/", "\\").replace(/^"|"$/g, "").replace(/\\+$/, "").toLowerCase();

function titleOf(path: string, product: string | null): string {
    const title = (product ?? "").replace(/[\u2122\u00ae\u00a9]/g, "").trim();
    if (!VAGUE_TITLE.test(title)) return title;
    const folder = path.split("\\").slice(1, -1).reverse().find(name => !VAGUE_FOLDER.test(name));
    return folder ?? win32.basename(path, ".exe");
}

export function createWindowsFinder(
    ask: Run = run,
    now: () => number = Date.now,
    places = { programData: process.env.ProgramData ?? "C:\\ProgramData", appData: process.env.APPDATA ?? "" },
): (rules: Rules) => Promise<Game[]> {
    /** Path and, for Java, command line of every running program, by name and process id. */
    let programs = new Map<string, { path: string; line: string }>();
    let folders: { name: string; folder: string }[] = [];
    let seenByWindows: { name: string; path: string }[] = [];
    /** Windows may take a moment to recognise a game, so what is new is looked at twice. */
    let again = false;
    /** The games Windows had recognised at the last check, as reg lists them. It may add one long after it started. */
    let recognised = "";
    /** When each running game was first seen. */
    let since = new Map<string, number>();

    /** What Steam has installed, by folder, and the game it says is running. */
    async function readSteam(): Promise<Steam> {
        const key = await ask("reg", ["query", STEAM_KEY]).catch(() => "");
        const id = Number(/RunningAppID\s+REG_DWORD\s+(\w+)/.exec(key)?.[1] ?? 0);
        const folder = /SteamPath\s+REG_SZ\s+(.+?)\s*$/m.exec(key)?.[1];
        const apps: Steam["apps"] = folder ? await steamApps([folder]) : new Map();
        return { apps, named: id ? [...apps.values()].flat().find(app => app.id === String(id))?.name : undefined };
    }

    /** By its folder, as Steam may stop naming a game that is still running. */
    function steamGame(name: string, folder: string, { apps, named }: Steam): string | undefined {
        if (TOOLS.test(folder) || SIDE.test(name)) return;
        const candidates = apps.get(folder) ?? [];
        if (candidates.length < 2) return candidates[0]?.name;
        return (candidates.find(app => app.name === named) ?? candidates.find(app => since.has(app.name)))?.name;
    }

    async function look(): Promise<Map<number, { path: string; line: string }>> {
        const text = await ask(POWERSHELL, ["-NoProfile", "-Command", SURVEY]).catch(() => "");
        let survey: Survey;
        try {
            survey = JSON.parse(text);
        } catch {
            return new Map();
        }
        const listed = survey.installed.filter(({ name, remove, maker }) => name && (REMOVER.test(remove ?? "") || /^GOG/i.test(maker ?? "")));
        const epic = await epicGames(join(places.programData, "Epic", "EpicGamesLauncher", "Data", "Manifests"));
        const heroic = await heroicGames(join(places.appData, "heroic"));
        folders = [...listed, ...epic, ...heroic]
            .flatMap(({ name, folder }) => (name && folder && !LAUNCHER.test(name) ? [{ name, folder: `${plain(folder)}\\` }] : []))
            // Not a whole drive, and the innermost folder first.
            .filter(({ folder }) => folder.length > 3)
            .sort((a, b) => b.folder.length - a.folder.length);
        seenByWindows = survey.seen.map(({ path, title }) => ({ path: plain(path), name: titleOf(path, title) }));
        return new Map(survey.running.map(({ id, path, line }) => [id, { path: path ?? "", line: line ?? "" }]));
    }

    async function identify(name: string, { path, line }: { path: string; line: string }, steam: () => Promise<Steam>): Promise<string | undefined> {
        if (name === BEDROCK || (JAVA.test(name) && MINECRAFT.test(line))) return "Minecraft";
        // Java runs anything.
        if (JAVA.test(name)) return;
        const seen = seenByWindows.find(game => (path ? game.path === plain(path) : win32.basename(game.path) === name));
        const at = plain(path) || (seen?.path ?? "");
        const folder = /\\steamapps\\common\\([^\\]+)\\/.exec(at)?.[1];
        if (folder) return steamGame(name, folder, await steam());
        if (path && !SIDE.test(name)) {
            const game =
                folders.find(({ folder }) => at.startsWith(folder))?.name ??
                /^\w:\\XboxGames\\([^\\]+)\\Content\\/i.exec(path)?.[1] ??
                (await itchGame(path));
            if (game) return game;
        }
        return seen?.name;
    }

    return async rules => {
        // Fails if this does, as no list is not the same as no games.
        const list = await ask("tasklist", ["/fo", "csv", "/nh"]);
        const running = [...list.matchAll(/^"([^"]+)","(\d+)"/gm)].map(([, name, pid]) => ({ name: name.toLowerCase(), pid: Number(pid) }));

        // Looking closer takes longer, so only for programs with a new name. Browsers start processes all the time.
        const byName = new Map([...programs].map(([key, program]) => [key.slice(key.indexOf(" ") + 1), program]));
        const known = ({ name, pid }: (typeof running)[number]) => programs.get(`${pid} ${name}`) ?? (JAVA.test(name) ? undefined : byName.get(name));
        const fresh = running.some(program => !known(program));
        const listed = await ask("reg", ["query", SEEN_KEY, "/s", "/v", "MatchedExeFullPath"]).catch(() => "");
        const closer = fresh || again || listed !== recognised ? await look() : undefined;
        again = fresh;
        recognised = listed;
        programs = new Map(
            running.map(program => {
                const [latest, before] = [closer?.get(program.pid), known(program)];
                // Windows may withhold a path that it gave before.
                return [`${program.pid} ${program.name}`, (latest?.path ? latest : before ?? latest) ?? { path: "", line: "" }];
            }),
        );

        let read: Promise<Steam> | undefined;
        const steam = () => (read ??= readSteam());
        const names = new Set<string>();
        for (const [key, program] of programs) {
            const name = key.slice(key.indexOf(" ") + 1);
            const game = rules.get(name) ?? (await identify(name, program, steam));
            if (game) names.add(game);
        }
        // Steam leaves the id behind if it crashes.
        if (running.some(({ name }) => name === "steam.exe")) {
            const { named } = await steam();
            if (named) names.add(named);
        }

        const time = now();
        since = new Map([...names].map(name => [name, since.get(name) ?? time]));
        return [...since].map(([name, started]) => ({ name, started })).sort((a, b) => b.started - a.started);
    };
}
