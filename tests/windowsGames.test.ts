import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

    const state = { running: 0, programs: ["System", "steam.exe"] as string[], commandLine: "", steam: true, clock: 0 };
    const asked: string[] = [];
    const find = createWindowsFinder(async (program, args) => {
        asked.push(program);
        if (program === "tasklist") return state.programs.map((name, index) => `"${name}","${index * 4}","Console","1","8 K"`).join("\r\n");
        if (program === "reg") {
            if (!state.steam) throw new Error("not found");
            return `\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    ${steam}\r\n    RunningAppID    REG_DWORD    0x${state.running.toString(16)}\r\n`;
        }
        assert.match(args.at(-1)!, /ProcessId=\d+/);
        return state.commandLine;
    }, () => ++state.clock);
    const names = async (rules = "") => (await find(parseRules(rules))).map(game => game.name);
    return { state, asked, names };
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

test("rules match programs in any case, without Steam installed", async () => {
    const { state, names } = machine();
    state.steam = false;
    state.programs = ["System", "DOOM.exe"];
    assert.deepEqual(await names("doom.exe => Doom"), ["Doom"]);
    assert.deepEqual(await names(), []);
});

test("Minecraft is found by its command line, asked for once per process", async () => {
    const { state, asked, names } = machine();
    state.programs.push("javaw.exe");
    state.commandLine = "javaw.exe -cp x org.example.Tool";
    assert.deepEqual(await names(), []);
    await names();
    assert.equal(asked.filter(program => program.includes("powershell")).length, 1);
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
