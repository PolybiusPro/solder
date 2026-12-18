import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import { findGames, parseRules, serveGames } from "../src/desktop/games.ts";
import { gameActivity } from "../src/plugins/gameActivity.ts";

interface FakeProcess {
    exe: string;
    args?: string[];
    env?: string[];
    started?: number;
}

/** A home folder with one Steam library, and a /proc holding the given processes. */
function machine(t: TestContext, processes: FakeProcess[]) {
    const root = mkdtempSync(join(tmpdir(), "solder-games-"));
    t.after(() => rmSync(root, { recursive: true }));
    const write = (path: string, text: string) => {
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
    processes.forEach(({ exe, args = [exe], env = [], started = 100 }, index) => {
        const pid = 1000 + index;
        write(`proc/${pid}/cmdline`, `${args.join("\0")}\0`);
        write(`proc/${pid}/environ`, `${env.join("\0")}\0`);
        write(`proc/${pid}/stat`, `${pid} (a ) name) S ${Array(18).fill(0).join(" ")} ${started} 0 0`);
        symlinkSync(exe, join(root, `proc/${pid}/exe`));
    });
    return { proc: join(root, "proc"), home: join(root, "home") };
}

const names = async (places: { proc: string; home: string }, rules = "") => (await findGames(parseRules(rules), places)).map(game => game.name);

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
    const state = { games: [] as string[], updates: 0, now: 1_000_000, asked: "" };
    let solder!: Solder;
    const scope: { SolderGame?: () => any } = {};
    const plugin = gameActivity(() => solder, {
        scope,
        now: () => state.now,
        ask: async rules => ((state.asked = rules), state.games),
    });
    solder = {
        find: () => ({ updatePresence: () => void state.updates++ }),
        option: (_: string, key: string) => (key in set ? set[key] : plugin.options![key].default),
    } as unknown as Solder;
    return { plugin, state, scope };
}

test("GameActivity shows a game, renews it before it expires, and clears it after", async t => {
    const { plugin, state, scope } = activity();
    t.after(() => plugin.stop!());
    state.games = ["Factorio"];
    plugin.start!();
    await plugin.check();
    const first = scope.SolderGame!();
    assert.deepEqual([first.text, first.emojiName, first.emojiId], ["Playing Factorio", "\u{1F3AE}", null]);
    assert.equal(Date.parse(first.expiresAt), state.now + 15 * 60_000);
    assert.equal(state.updates, 1);

    state.now += 60_000;
    await plugin.check();
    assert.equal(state.updates, 1, "an unchanged game is not sent again");

    state.now += 10 * 60_000;
    await plugin.check();
    assert.equal(Date.parse(scope.SolderGame!().expiresAt), state.now + 15 * 60_000);
    assert.equal(state.updates, 2);

    state.games = [];
    await plugin.check();
    assert.equal(scope.SolderGame!(), null);
    assert.equal(state.updates, 3);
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
