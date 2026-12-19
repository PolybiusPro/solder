// SPDX-License-Identifier: GPL-3.0-or-later
// Entry point of SolderInstaller.exe, which is this and Solder's files inside a copy of Node.

import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { getAsset } from "node:sea";
import { setTimeout as wait } from "node:timers/promises";

import { setup } from "./setup.ts";
import { fluxerProcesses, WINDOWS_FLUXER } from "./windows.ts";

const FILES = ["main.mjs", "preload.cjs", "solder.mjs"];

async function main() {
    const [command, dir = WINDOWS_FLUXER] = process.argv.slice(2);
    const input = createInterface({ input: process.stdin, output: process.stdout });
    let closed = false;
    input.once("close", () => (closed = true));
    const ask = (text: string) =>
        new Promise<string | undefined>(done => {
            if (closed) return done(undefined);
            const gone = () => done(undefined);
            input.once("close", gone);
            input.question(text, answer => {
                input.off("close", gone);
                done(answer);
            });
        });

    console.log("Solder, a client mod for Fluxer. Not affiliated with Fluxer.\n");
    try {
        const done = await setup(
            {
                dir,
                home: join(process.env.LOCALAPPDATA!, "solder"),
                files: Object.fromEntries(FILES.map(name => [name, getAsset(name, "utf8")])),
                processes: () => fluxerProcesses(dir),
                stop(pids, force) {
                    const args = pids.flatMap(pid => ["/PID", String(pid)]);
                    spawnSync("taskkill", force ? ["/F", ...args] : args, { windowsHide: true });
                },
                start: () => spawn(join(dir, "Fluxer.exe"), { cwd: dir, detached: true, stdio: "ignore" }).unref(),
                wait: ms => wait(ms),
                ask,
                say: text => console.log(text),
            },
            command,
        );
        if (!done) process.exitCode = 1;
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
    }
    // A double-clicked installer has the window to itself, which would close before this is read.
    if (command === undefined) await ask("\nPress Enter to close this window. ");
    input.close();
}

void main();
