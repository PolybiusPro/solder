import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { gzipSync } from "node:zlib";

import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import { findGames, parseRules, serveGames } from "../src/desktop/games.ts";
import { gameActivity } from "../src/plugins/gameActivity.ts";

interface FakeProcess {
    exe: string;
    args?: string[];
    env?: string[];
    started?: number;
    cgroup?: string;
}

/** A home folder with one Steam library, and a /proc holding the given processes. */
function machine(t: TestContext, processes: FakeProcess[], files: Record<string, string | Buffer> = {}) {
    const root = mkdtempSync(join(tmpdir(), "solder-games-"));
    t.after(() => rmSync(root, { recursive: true }));
    const write = (path: string, text: string | Buffer) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), text);
    };
    const manifest = (id: number, name: string, folder: string) =>
        write(`library/steamapps/appmanifest_${id}.acf`, `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n\t"installdir"\t\t"${folder}"\n}`);
    write("home/.steam/steam/steamapps/libraryfolders.vdf", `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${root}/library"\n\t}\n}`);
    manifest(427520, "Factorio", "Factorio");
    manifest(1, "Shared One", "Shared");
    manifest(2, "Shared Two", "Shared");
    manifest(3, "Proton 9.0", "Proton 9.0");
    mkdirSync(join(root, "proc/self"), { recursive: true });
    processes.forEach(({ exe, args = [exe], env = [], started = 100, cgroup = "" }, index) => {
        const pid = 1000 + index;
        write(`proc/${pid}/cmdline`, `${args.join("\0")}\0`);
        write(`proc/${pid}/cgroup`, cgroup);
        write(`proc/${pid}/environ`, `${env.join("\0")}\0`);
        write(`proc/${pid}/stat`, `${pid} (a ) name) S ${Array(18).fill(0).join(" ")} ${started} 0 0`);
        symlinkSync(exe, join(root, `proc/${pid}/exe`));
    });
    for (const [path, content] of Object.entries(files)) write(path, content);
    return { proc: join(root, "proc"), home: join(root, "home"), shared: [join(root, "share")] };
}

const names = async (places: { proc: string; home: string; shared: string[] }, rules = "") => (await findGames(parseRules(rules), places)).map(game => game.name);

test("a native Steam game is named by its manifest", async t => {
    assert.deepEqual(await names(machine(t, [{ exe: "/mnt/x/steamapps/common/Factorio/bin/x64/factorio" }])), ["Factorio"]);
});

test("a Proton game is found by its Windows path, and Proton itself is not a game", async t => {
    const proton = "/mnt/x/steamapps/common/Proton 9.0/files/bin";
    const places = machine(t, [
        { exe: `${proton}/wine64-preloader`, args: ["S:\\steamapps\\common\\Factorio\\factorio.exe"] },
        { exe: `${proton}/wine64-preloader`, args: ["C:\\windows\\system32\\services.exe"] },
        { exe: `${proton}/wineserver` },
        { exe: "/usr/bin/python3.13", args: ["python3", "/mnt/x/steamapps/common/Proton 9.0/proton", "run"] },
        { exe: "/mnt/x/steamapps/common/SteamLinuxRuntime_4/srt-bwrap" },
    ]);
    assert.deepEqual(await names(places), ["Factorio"]);
});

test("a Proton game started by a relative path is found by SteamAppId, but not by its helpers alone", async t => {
    const exe = "/run/host/usr/share/steam/compatibilitytools.d/proton/files/lib/wine/i386-unix/wine64-preloader";
    const env = ["SteamAppId=427520"];
    const helpers = [
        { exe, env, args: ["C:\\windows\\system32\\services.exe"] },
        { exe, env, args: ["\\\\?\\Z:\\run\\host\\usr\\share\\steam\\xalia.exe"] },
    ];
    assert.deepEqual(await names(machine(t, [...helpers, { exe, env, args: ["..\\bin\\factorio.exe", "--vulkan"] }])), ["Factorio"]);
    assert.deepEqual(await names(machine(t, helpers)), []);
    assert.deepEqual(await names(machine(t, [{ exe, env: ["SteamAppId=0"], args: ["game.exe"] }])), []);
});

test("a folder shared by two apps is settled by SteamAppId, or left out", async t => {
    const exe = "/mnt/x/steamapps/common/Shared/game";
    assert.deepEqual(await names(machine(t, [{ exe, env: ["A=1", "SteamAppId=2"] }])), ["Shared Two"]);
    assert.deepEqual(await names(machine(t, [{ exe }])), []);
});

test("rules name games that Steam does not, and win over Steam", async t => {
    const places = machine(t, [
        { exe: "/usr/bin/wine64-preloader", args: ["Z:\\opt\\Quake\\QUAKE.exe"] },
        { exe: "/mnt/x/steamapps/common/Factorio/factorio", started: 200 },
        { exe: "/usr/bin/zsh" },
    ]);
    assert.deepEqual(await names(places, "quake.exe => Quake\nfactorio=>The Factory\nbroken"), ["The Factory", "Quake"]);
});

test("Minecraft is recognised under java, other java programs are not", async t => {
    const exe = "/usr/lib/jvm/java-21-openjdk/bin/java";
    const places = machine(t, [
        { exe, args: ["java", "-Xmx2G", "net.minecraft.client.main.Main"] },
        { exe, args: ["java", "-jar", "tool.jar"] },
    ]);
    assert.deepEqual(await names(places), ["Minecraft"]);
});

test("each game is listed once, the latest started first", async t => {
    const places = machine(t, [
        { exe: "/mnt/x/steamapps/common/Factorio/factorio", started: 100 },
        { exe: "/mnt/x/steamapps/common/Factorio/helper", started: 900 },
        { exe: "/opt/quake", started: 500 },
    ]);
    assert.deepEqual(await names(places, "quake => Quake"), ["Quake", "Factorio"]);
});

test("Heroic games are named by its libraries, native or under Wine", async t => {
    const heroic = "home/.config/heroic";
    const files = {
        [`${heroic}/store_cache/legendary_library.json`]: JSON.stringify({ library: [{ app_name: "Sugar", title: "Rocket League" }] }),
        [`${heroic}/store_cache/gog_library.json`]: JSON.stringify({ games: [{ app_name: "1207658924", title: "Unreal Tournament" }] }),
        [`${heroic}/sideload_apps/library.json`]: "not json",
    };
    const wine = "/opt/wine-ge/bin/wine64-preloader";
    const places = machine(
        t,
        [
            { exe: wine, args: ["Z:\\games\\RocketLeague.exe"], env: ["HEROIC_APP_NAME=Sugar"], started: 3 },
            { exe: "/games/ut/ut-bin", env: ["HEROIC_APP_NAME=1207658924"], started: 2 },
            { exe: "/games/other", env: ["HEROIC_APP_NAME=unknown"] },
        ],
        files,
    );
    assert.deepEqual(await names(places), ["Rocket League", "Unreal Tournament"]);
    const left = [{ exe: wine, args: ["C:\\windows\\system32\\services.exe"], env: ["HEROIC_APP_NAME=Sugar"] }, { exe: "/opt/wine-ge/bin/wineserver", env: ["HEROIC_APP_NAME=Sugar"] }];
    assert.deepEqual(await names(machine(t, left, files)), [], "Wine left running after the game");
});

test("Lutris names its games itself, and GAME_NAME alone means nothing", async t => {
    const exe = "/usr/bin/wine64-preloader";
    const args = ["D:\\Overwatch.exe"];
    assert.deepEqual(await names(machine(t, [{ exe, args, env: ["GAME_NAME=Overwatch", "LUTRIS_GAME_UUID=1-2"] }])), ["Overwatch"]);
    assert.deepEqual(await names(machine(t, [{ exe, args, env: ["GAME_NAME=Overwatch"] }])), []);
    assert.deepEqual(await names(machine(t, [{ exe: "/home/u/.local/share/Steam/ubuntu12_32/steam", env: ["GAME_NAME=Dota 2", "LUTRIS_GAME_UUID=1-2"] }])), []);
});

test("a game added to Steam by hand is named by its shortcut, a launcher is not a game", async t => {
    const entry = (id: number, name: string) => {
        const raw = Buffer.alloc(4);
        raw.writeUInt32LE(id);
        return Buffer.concat([Buffer.from("\x000\0\x02appid\0", "latin1"), raw, Buffer.from(`\x01AppName\0${name}\0\x01Exe\0"/games/x"\0\x08`)]);
    };
    const [game, launcher] = [3199158233, 2500000010];
    const files = { "home/.steam/steam/userdata/42/config/shortcuts.vdf": Buffer.concat([entry(game, "Pok\u00e9mon Uranium"), entry(launcher, "Heroic Games Launcher")]) };
    const env = (id: number) => ["SteamAppId=0", `SteamGameId=${(BigInt(id) << 32n) | 0x02000000n}`];
    const places = machine(t, [{ exe: "/games/uranium", env: env(game) }, { exe: "/opt/heroic/heroic", env: env(launcher) }], files);
    assert.deepEqual(await names(places), ["Pok\u00e9mon Uranium"]);
    assert.deepEqual(await names(machine(t, [{ exe: "/games/factorio", env: ["SteamGameId=427520"] }], files)), [], "an ordinary Steam id is no shortcut");
});

test("an itch.io game is named by its receipt, a tool is not a game", async t => {
    const receipt = (game: object) => gzipSync(JSON.stringify({ game }));
    const files = {
        "home/.config/itch/apps/celeste-classic/.itch/receipt.json.gz": receipt({ title: "Celeste Classic", classification: "game" }),
        "home/.config/itch/apps/aseprite/.itch/receipt.json.gz": receipt({ title: "Aseprite", classification: "tool" }),
    };
    const { home } = machine(t, [], files);
    const places = machine(t, [{ exe: `${home}/.config/itch/apps/celeste-classic/celeste` }, { exe: `${home}/.config/itch/apps/aseprite/aseprite` }]);
    assert.deepEqual(await names(places), ["Celeste Classic"]);
});

test("games in the desktop's menu are found by program, by script, and by the group the desktop starts them in", async t => {
    const entry = (name: string, exec: string, categories = "Game;ArcadeGame;") => `[Desktop Entry]\nName[de]=Nein\nName=${name}\nExec=${exec}\nCategories=${categories}\n\n[Desktop Action x]\nName=Other\nExec=other\n`;
    const files = {
        "share/applications/supertuxkart.desktop": entry("SuperTuxKart", "supertuxkart %u"),
        "share/applications/0ad.desktop": entry("0 A.D.", "/usr/bin/0ad"),
        "share/applications/gog_com-Braid_1.desktop": entry("Braid", '"/home/u/GOG Games/Braid/start.sh"'),
        "share/applications/steam.desktop": entry("Steam", "/usr/bin/steam-runtime %U", "Network;Game;"),
        "share/applications/Factorio.desktop": entry("Factorio", "steam steam://rungameid/427520"),
        "share/applications/mangohud.desktop": entry("Tweaker", "tweaker", "Game;Utility;"),
        "share/applications/kate.desktop": entry("Kate", "kate", "Utility;"),
        "home/.local/share/flatpak/exports/share/applications/org.kde.kpat.desktop": entry("KPatience", "/usr/bin/flatpak run --command=kpat org.kde.kpat"),
    };
    const group = (unit: string) => `0::/user.slice/user-1000.slice/user@1000.service/app.slice/${unit}\n`;
    const one = (process: FakeProcess) => names(machine(t, [process], files));
    assert.deepEqual(await one({ exe: "/usr/games/supertuxkart" }), ["SuperTuxKart"]);
    assert.deepEqual(await one({ exe: "/usr/bin/pyrogenesis", cgroup: group("app-0ad@1f2e.service") }), ["0 A.D."]);
    assert.deepEqual(await one({ exe: "/usr/bin/bash", args: ["/bin/sh", "/usr/bin/0ad"] }), ["0 A.D."]);
    assert.deepEqual(await one({ exe: "/usr/bin/bash", args: ["bash", "/home/u/GOG Games/Braid/start.sh"] }), ["Braid"]);
    assert.deepEqual(await one({ exe: "/home/u/other/start.sh" }), []);
    assert.deepEqual(await one({ exe: "/app/bin/kpat", cgroup: group("app-flatpak-org.kde.kpat-4242.scope") }), ["KPatience"]);
    assert.deepEqual(await one({ exe: "/x", cgroup: group("app-gnome-gog_com\\x2dBraid_1-77.scope") }), ["Braid"]);
    for (const exe of ["/usr/bin/kate", "/usr/bin/tweaker", "/usr/bin/other", "/usr/bin/flatpak"]) assert.deepEqual(await one({ exe }), [], exe);
    assert.deepEqual(await one({ exe: "/usr/bin/x", cgroup: group("app-steam@1.service") }), []);
    assert.deepEqual(await one({ exe: "/usr/bin/x", cgroup: group("app-Factorio@1.service") }), [], "Steam started from a game's menu entry");
});

test("a machine without Steam has no games and no errors", async t => {
    const places = machine(t, [{ exe: "/mnt/x/steamapps/common/Factorio/factorio" }]);
    assert.deepEqual(await names({ ...places, home: "/nonexistent" }), []);
});

test("only Solder's own address is answered, with the rules passed on", async () => {
    const asked: unknown[] = [];
    const handler = serveGames(() => new Response("fluxer"), async rules => (asked.push([...rules]), [{ name: "Quake", started: 1 }]));
    assert.equal(await (await handler(new Request("https://app.invalid/index.html"))).text(), "fluxer");
    const response = await handler(new Request(`https://app.invalid/solder/games?rules=${encodeURIComponent("q.exe => Quake")}`));
    assert.deepEqual(await response.json(), [{ name: "Quake", started: 1 }]);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(asked, [[["q.exe", "Quake"]]]);
});

function activity(set: Record<string, unknown> = {}) {
    const state = { games: [] as string[], updates: 0, now: 1_000_000, asked: "", fails: false };
    let solder!: Solder;
    const scope: { SolderGame?: () => any; SolderSettingsSaved?: () => void } = {};
    const plugin = gameActivity(() => solder, {
        scope,
        now: () => state.now,
        ask: async rules => {
            state.asked = rules;
            if (state.fails) throw new Error("no answer");
            return state.games;
        },
    });
    solder = {
        find: () => ({ updatePresence: () => void state.updates++ }),
        option: (_: string, key: string) => (key in set ? set[key] : plugin.options![key].default),
    } as unknown as Solder;
    return { plugin, state, scope };
}

test("GameActivity shows a game, sends it again each minute, and clears it after", async t => {
    const { plugin, state, scope } = activity();
    t.after(() => plugin.stop!());
    state.games = ["Factorio"];
    plugin.start!();
    await plugin.check();
    const first = scope.SolderGame!();
    assert.deepEqual([first.text, first.emojiName, first.emojiId], ["Playing Factorio", "\u{1F3AE}", null]);
    assert.equal(Date.parse(first.expiresAt), state.now + 15 * 60_000);
    assert.equal(state.updates, 1);

    state.now += 45_000;
    await plugin.check();
    assert.equal(state.updates, 1, "not sent again at every check");

    state.now += 15_000;
    await plugin.check();
    assert.equal(Date.parse(scope.SolderGame!().expiresAt), state.now + 15 * 60_000);
    assert.equal(state.updates, 2);

    state.games = [];
    await plugin.check();
    assert.equal(scope.SolderGame!(), null);
    assert.equal(state.updates, 3);
});

test("GameActivity keeps the game when a check fails, unless it was switched off", async t => {
    const set: Record<string, unknown> = {};
    const { plugin, state, scope } = activity(set);
    t.after(() => plugin.stop!());
    state.games = ["Factorio"];
    plugin.start!();
    await plugin.check();
    state.fails = true;
    await plugin.check();
    assert.equal(scope.SolderGame!().text, "Playing Factorio");
    const late = plugin.check();
    set.show = false;
    await late;
    assert.equal(scope.SolderGame!(), null);
});

test("GameActivity skips ignored games and uses your wording", async t => {
    const { plugin, state, scope } = activity({ ignore: "wallpaper engine, Other", text: "in {game}", rules: "a => b" });
    t.after(() => plugin.stop!());
    state.games = ["Wallpaper Engine", "Factorio"];
    plugin.start!();
    await plugin.check();
    assert.equal(scope.SolderGame!().text, "in Factorio");
    assert.equal(state.asked, "a => b");
});

test("GameActivity hides the game while it is switched off, without asking for games", async t => {
    const set: Record<string, unknown> = {};
    const { plugin, state, scope } = activity(set);
    t.after(() => plugin.stop!());
    state.games = ["Factorio"];
    plugin.start!();
    await plugin.check();
    const late = plugin.check();
    set.show = false;
    await late;
    assert.equal(scope.SolderGame!(), null, "switched off during a check");
    state.asked = "";
    set.rules = "a => b";
    await plugin.check();
    assert.deepEqual([scope.SolderGame!(), state.asked], [null, ""]);
    set.show = true;
    await plugin.check();
    assert.equal(scope.SolderGame!().text, "Playing Factorio");
});

test("GameActivity clears the status when stopped, even with a check under way", async () => {
    const { plugin, state, scope } = activity();
    state.games = ["Factorio"];
    plugin.start!();
    await plugin.check();
    const late = plugin.check();
    plugin.stop!();
    await late;
    assert.equal(scope.SolderGame, undefined);
    assert.equal(state.updates, 2);
});

test("GameActivity sends the game again at once when the server puts your saved status back", async t => {
    const { plugin, state, scope } = activity();
    t.after(() => plugin.stop!());
    plugin.start!();
    await plugin.check();
    scope.SolderSettingsSaved!();
    assert.equal(state.updates, 0, "nothing to send with no game running");

    state.games = ["Factorio"];
    await plugin.check();
    assert.equal(state.updates, 1);
    state.now += 5_000;
    scope.SolderSettingsSaved!();
    assert.equal(state.updates, 2);
    assert.equal(Date.parse(scope.SolderGame!().expiresAt), state.now + 15 * 60_000, "a new lease, so Fluxer sees a change to send");

    plugin.stop!();
    assert.equal(scope.SolderSettingsSaved, undefined);
});

test("the settings patch tells GameActivity after Fluxer applies the server's settings", () => {
    const source = "function a(e,t){s.default.updateUserSettings(e),i.A.sortGuilds()}";
    const { applied, source: patched } = patchSource(source, gameActivity(() => ({}) as Solder).patches!);
    assert.equal(applied.length, 1);
    const order: string[] = [];
    const run = (window: object) =>
        new Function("window", "s", "i", `${patched};a({})`)(
            window,
            { default: { updateUserSettings: () => void order.push("settings") } },
            { A: { sortGuilds: () => void order.push("guilds") } },
        );
    run({ SolderSettingsSaved: () => void order.push("game") });
    assert.deepEqual(order, ["settings", "game", "guilds"]);
    run({});
    assert.deepEqual(order.slice(3), ["settings", "guilds"]);
});

test("the presence patch prefers the game over your own status", () => {
    const source = "apply(t){let c=(0,o.FE)(t.getCustomStatus());this.customStatus=c?{...c}:null}";
    const { applied, source: patched } = patchSource(source, gameActivity(() => ({}) as Solder).patches!);
    assert.equal(applied.length, 1);
    const run = (window: object) => {
        const object = new Function("window", "o", `return { ${patched} }`)(window, { FE: (status: unknown) => status });
        object.apply({ getCustomStatus: () => ({ text: "own" }) });
        return object.customStatus.text;
    };
    assert.equal(run({ SolderGame: () => ({ text: "game" }) }), "game");
    assert.equal(run({ SolderGame: () => null }), "own");
    assert.equal(run({}), "own");
});
