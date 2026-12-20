import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { parseRules } from "../src/desktop/games.ts";
import { createWindowsFinder } from "../src/desktop/windowsGames.ts";

function machine() {
    const steam = mkdtempSync(join(tmpdir(), "solder-steam-"));
    const library = mkdtempSync(join(tmpdir(), "solder-library-"));
    for (const [folder, id, name] of [[steam, 10, "Quake"], [library, 20, "Half-Life: \u00c9dition"]] as const) {
        mkdirSync(join(folder, "steamapps"));
        writeFileSync(join(folder, "steamapps", `appmanifest_${id}.acf`), `"AppState" { "appid" "${id}" "name" "${name}" "installdir" "g${id}" }`);
    }
    // Steam doubles the backslashes in this file.
    writeFileSync(join(steam, "steamapps", "libraryfolders.vdf"), `"0" { "path" "${library.replaceAll("\\", "\\\\")}" }`);

    const state = {
        running: 0,
        programs: ["System", "steam.exe"] as string[],
        /** By program name. */
        paths: {} as Record<string, string>,
        commandLine: "",
        installed: [] as { name: string; folder: string; remove?: string; maker?: string }[],
        seen: [] as { path: string; title: string | null }[],
        steam: true,
        clock: 0,
    };
    const places = { programData: mkdtempSync(join(tmpdir(), "solder-data-")), appData: mkdtempSync(join(tmpdir(), "solder-roaming-")) };
    const asked: string[] = [];
    const find = createWindowsFinder(async (program, args) => {
        asked.push(program);
        if (program === "tasklist") return state.programs.map((name, index) => `"${name}","${index * 4}","Console","1","8 K"`).join("\r\n");
        if (program === "reg" && args[1].includes("GameConfigStore")) {
            // It also fails when there is nothing to list.
            if (!state.seen.length) throw new Error("not found");
            return state.seen.map(({ path }, index) => `\r\nHKEY_CURRENT_USER\\System\\GameConfigStore\\Children\\${index}\r\n    MatchedExeFullPath    REG_SZ    ${path}\r\n`).join("");
        }
        if (program === "reg") {
            if (!state.steam) throw new Error("not found");
            return `\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    ${steam}\r\n    RunningAppID    REG_DWORD    0x${state.running.toString(16)}\r\n`;
        }
        assert.doesNotMatch(args.at(-1)!, /"/, "double quotes do not survive");
        const running = state.programs.map((name, index) => ({ id: index * 4, path: state.paths[name] ?? null, line: name.startsWith("java") ? state.commandLine : null }));
        return JSON.stringify({ running, installed: state.installed, seen: state.seen });
    }, () => ++state.clock, places);
    const names = async (rules = "") => (await find(parseRules(rules))).map(game => game.name);
    const looks = () => asked.filter(program => program.includes("powershell")).length;
    /** Whether this one program is taken for a game. */
    const playing = async (path: string) => {
        const name = path.split("\\").at(-1)!;
        state.programs = [name];
        state.paths = { [name]: path };
        const [game] = await names();
        state.programs = [];
        await names();
        return game;
    };
    return { state, steam, places, looks, names, playing };
}

test("the game Steam is running is named from its manifest, in any library", async () => {
    const { state, names } = machine();
    assert.deepEqual(await names(), []);
    state.running = 10;
    assert.deepEqual(await names(), ["Quake"]);
    state.running = 20;
    assert.deepEqual(await names(), ["Half-Life: \u00c9dition"]);
    state.running = 999;
    assert.deepEqual(await names(), [], "not an installed app");
});

test("a game id left behind by a Steam that is gone is ignored", async () => {
    const { state, names } = machine();
    state.running = 10;
    state.programs = ["System"];
    assert.deepEqual(await names(), []);
});

test("a Steam game stays while its program runs, also when Steam stops naming it", async () => {
    const { state, names } = machine();
    const path = "F:\\SteamLibrary\\steamapps\\common\\g20\\bin\\hl.exe";
    state.programs.push("hl.exe");
    state.paths = { "hl.exe": path };
    state.running = 20;
    assert.deepEqual(await names(), ["Half-Life: \u00c9dition"]);
    state.running = 0;
    state.programs.push("browser.exe");
    assert.deepEqual(await names(), ["Half-Life: \u00c9dition"], "switched to another program");
    state.programs = ["System", "steam.exe", "browser.exe"];
    assert.deepEqual(await names(), [], "closed");
});

test("a Steam game whose path is withheld is found by the one Windows has recognised", async () => {
    const { state, names } = machine();
    state.programs.push("quake.exe");
    state.seen = [{ path: "C:\\Steam\\steamapps\\common\\g10\\quake.exe", title: "Q" }];
    assert.deepEqual(await names(), ["Quake"]);
});

test("programs beside a Steam game, and Steam's own tools, are not games", async () => {
    const { steam, playing } = machine();
    writeFileSync(join(steam, "steamapps", "appmanifest_228980.acf"), '"AppState" { "appid" "228980" "name" "Steamworks Common Redistributables" "installdir" "Steamworks Shared" }');
    assert.equal(await playing("C:\\Steam\\steamapps\\common\\g10\\quake.exe"), "Quake");
    assert.equal(await playing("C:\\Steam\\steamapps\\common\\g10\\UnityCrashHandler64.exe"), undefined);
    assert.equal(await playing("C:\\Steam\\steamapps\\common\\Steamworks Shared\\dotnet.exe"), undefined);
});

test("a folder shared by two Steam games is settled by the one Steam last named, or left out", async () => {
    const { state, steam, names } = machine();
    writeFileSync(join(steam, "steamapps", "appmanifest_11.acf"), '"AppState" { "appid" "11" "name" "Quake Mod" "installdir" "g10" }');
    state.programs.push("quake.exe");
    state.paths = { "quake.exe": "C:\\Steam\\steamapps\\common\\g10\\quake.exe" };
    assert.deepEqual(await names(), []);
    state.running = 11;
    assert.deepEqual(await names(), ["Quake Mod"]);
    state.running = 0;
    assert.deepEqual(await names(), ["Quake Mod"]);
});

test("a path that Windows withholds later is still known", async () => {
    const { state, names } = machine();
    state.installed = [{ name: "Anno 1800", folder: "D:\\Ubi\\Anno 1800", remove: "uplay://uninstall/4553" }];
    state.programs = ["anno1800.exe"];
    state.paths = { "anno1800.exe": "D:\\Ubi\\Anno 1800\\anno1800.exe" };
    assert.deepEqual(await names(), ["Anno 1800"]);
    state.paths = {};
    state.programs.push("browser.exe");
    assert.deepEqual(await names(), ["Anno 1800"]);
});

test("rules match programs in any case, without Steam installed", async () => {
    const { state, names } = machine();
    state.steam = false;
    state.programs = ["System", "DOOM.exe"];
    assert.deepEqual(await names("doom.exe => Doom"), ["Doom"]);
    assert.deepEqual(await names(), []);
});

test("Minecraft is found by its command line, looked up for each process", async () => {
    const { state, looks, names } = machine();
    state.programs.push("javaw.exe");
    state.commandLine = "javaw.exe -cp x org.example.Tool";
    assert.deepEqual(await names(), []);
    await names();
    await names();
    assert.equal(looks(), 2, "once, and once more for what Windows learns late");
    state.programs.push("javaw.exe");
    state.commandLine = "javaw.exe -cp x net.minecraft.client.main.Main --username dude";
    assert.deepEqual(await names(), ["Minecraft"]);
    state.programs = ["System", "Minecraft.Windows.exe"];
    assert.deepEqual(await names(), ["Minecraft"], "the Bedrock edition");
});

test("the game seen last comes first", async () => {
    const { state, names } = machine();
    const rules = "a.exe => A\nb.exe => B";
    state.programs = ["b.exe"];
    await names(rules);
    state.programs = ["a.exe", "b.exe"];
    assert.deepEqual(await names(rules), ["A", "B"]);
    state.programs = ["a.exe"];
    await names(rules);
    state.programs = ["a.exe", "b.exe"];
    assert.deepEqual(await names(rules), ["B", "A"], "restarted");
});

test("games from other launchers are found by their folder", async () => {
    const { state, places, playing } = machine();
    const write = (root: string, path: string, value: unknown) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), JSON.stringify(value));
    };
    state.installed = [
        { name: "VALORANT", folder: "C:/Riot Games/VALORANT/live", remove: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe" --uninstall-product=valorant' },
        { name: "Riot Client", folder: "C:/Riot Games/Riot Client", remove: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe" --uninstall-product=Riot_Client' },
        { name: "DOOM + DOOM II", folder: "C:\\GOG\\DOOM + DOOM II\\", maker: "GOG.com" },
        { name: "GOG GALAXY", folder: "C:\\GOG\\", maker: "GOG.com" },
        { name: "Anno 1800", folder: "D:\\Ubi\\Anno 1800", remove: '"C:\\Ubisoft\\upc.exe" uplay://uninstall/4553' },
        { name: "Blender", folder: "C:\\Program Files\\Blender", remove: "msiexec", maker: "Blender Foundation" },
    ];
    const manifest = (name: string, folder: string, categories: string[]) => ({ DisplayName: name, InstallLocation: folder, AppCategories: categories });
    write(places.programData, "Epic/EpicGamesLauncher/Data/Manifests/a.item", manifest("Fortnite", "E:\\Epic\\Fortnite", ["public", "games"]));
    write(places.programData, "Epic/EpicGamesLauncher/Data/Manifests/b.item", manifest("Unreal Engine", "E:\\Epic\\UE_5", ["engines"]));
    write(places.appData, "heroic/store_cache/gog_library.json", { games: [{ app_name: "7", title: "Hollow Knight", install: {} }] });
    write(places.appData, "heroic/gog_store/installed.json", { installed: [{ appName: "7", install_path: "E:\\Heroic\\Hollow Knight" }] });

    assert.equal(await playing("C:\\Riot Games\\VALORANT\\live\\VALORANT.exe"), "VALORANT");
    assert.equal(await playing("C:\\Riot Games\\Riot Client\\RiotClientServices.exe"), undefined);
    assert.equal(await playing("C:\\GOG\\DOOM + DOOM II\\doom_gog.exe"), "DOOM + DOOM II");
    assert.equal(await playing("C:\\GOG\\GalaxyClient.exe"), undefined);
    assert.equal(await playing("d:\\ubi\\anno 1800\\Bin\\Win64\\Anno1800.exe"), "Anno 1800");
    assert.equal(await playing("D:\\Ubi\\Anno 1800 Tools\\tool.exe"), undefined, "a folder that only starts the same");
    assert.equal(await playing("C:\\Program Files\\Blender\\blender.exe"), undefined);
    assert.equal(await playing("E:\\Epic\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe"), "Fortnite");
    assert.equal(await playing("E:\\Epic\\Fortnite\\CrashReportClient.exe"), undefined);
    assert.equal(await playing("E:\\Epic\\UE_5\\UnrealEditor.exe"), undefined);
    assert.equal(await playing("E:\\Heroic\\Hollow Knight\\hollow_knight.exe"), "Hollow Knight");
    assert.equal(await playing("F:\\XboxGames\\Sea of Thieves\\Content\\SoTGame.exe"), "Sea of Thieves");
});

test("games that Windows has recognised count, whatever started them", async () => {
    const { state, names, playing } = machine();
    state.seen = [
        { path: "D:\\Indie\\Tunic\\tunic.exe", title: "TUNIC\u2122" },
        { path: "D:\\Indie\\Abiotic Factor\\Game\\Binaries\\Win64\\Shipping.exe", title: "BootstrapPackagedGame" },
        { path: "C:\\jdk\\bin\\javaw.exe", title: "OpenJDK" },
        { path: "F:\\SteamLibrary\\steamapps\\common\\Starfield\\Starfield.exe", title: "Starfield" },
    ];
    assert.equal(await playing("D:\\Indie\\Tunic\\tunic.exe"), "TUNIC");
    assert.equal(await playing("C:\\Other\\tunic.exe"), undefined);
    assert.equal(await playing("D:\\Indie\\Abiotic Factor\\Game\\Binaries\\Win64\\Shipping.exe"), "Abiotic Factor");
    assert.equal(await playing("C:\\jdk\\bin\\javaw.exe"), undefined);
    assert.equal(await playing("F:\\SteamLibrary\\steamapps\\common\\Starfield\\Starfield.exe"), undefined, "left to Steam");
    state.paths = {};
    state.programs = ["tunic.exe"];
    assert.deepEqual(await names(), ["TUNIC"], "by name when the path is withheld");
});

test("a game that Windows recognises a moment after it starts is still found", async () => {
    const { state, names } = machine();
    const path = "D:\\Indie\\new.exe";
    state.programs = ["new.exe"];
    state.paths = { "new.exe": path };
    assert.deepEqual(await names(), []);
    state.seen = [{ path, title: "New" }];
    assert.deepEqual(await names(), ["New"]);
});

test("a game that Windows recognises long after it starts is found, with one more look", async () => {
    const { state, looks, names } = machine();
    const path = "D:\\Indie\\new.exe";
    state.programs = ["new.exe"];
    state.paths = { "new.exe": path };
    for (let check = 0; check < 5; check++) assert.deepEqual(await names(), []);
    const before = looks();
    state.seen = [{ path, title: "New" }];
    for (let check = 0; check < 5; check++) assert.deepEqual(await names(), ["New"]);
    assert.equal(looks(), before + 1);
});

test("more processes of a running program are not looked up", async () => {
    const { state, looks, names } = machine();
    state.programs = ["browser.exe"];
    await names();
    await names();
    state.programs = ["browser.exe", "browser.exe", "browser.exe"];
    await names();
    assert.equal(looks(), 2);
});
