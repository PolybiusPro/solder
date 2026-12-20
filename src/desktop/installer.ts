// SPDX-License-Identifier: GPL-3.0-or-later
// Entry point of SolderInstaller.exe, which is this and Solder's files inside a copy of Node. Opened
// without a command it shows a window.

import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { getAsset } from "node:sea";
import { setTimeout as wait } from "node:timers/promises";

import { runWindow } from "./installerWindow.ts";
import { type Machine, setup } from "./setup.ts";
import { openWindow } from "./windowHost.ts";
import { findWindowsFluxer, fluxerFolder, fluxerProcesses, WINDOWS_FLUXER } from "./windows.ts";

/** Put in by scripts/installer.ts. */
declare const SOLDER_VERSION: string;

const FILES = ["main.mjs", "preload.cjs", "solder.mjs"];

const machine = (dir: string, say: (text: string) => void): Machine => ({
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
    say,
});

/** The one thing left to say it with when PowerShell does not run. */
function sayInTerminal() {
    const text = "Solder's installer could not open its window, which needs Windows PowerShell. It may be blocked on this computer.";
    // Quoted by hand, as start takes its first quoted word for the title.
    const command = `/d /c start "Solder" cmd.exe /d /k "echo ${text}"`;
    spawn("cmd.exe", [command], { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true }).unref();
}

async function main() {
    const [command, folder] = process.argv.slice(2);
    if (command !== undefined) {
        return setup(machine(folder === undefined ? WINDOWS_FLUXER : (fluxerFolder(folder) ?? folder), text => console.log(text)), command);
    }
    const window = await openWindow(`Solder ${SOLDER_VERSION}`).catch(error => {
        sayInTerminal();
        throw error;
    });
    await runWindow(window, { find: () => findWindowsFluxer(), folder: fluxerFolder, machine });
    window.close();
}

main().catch(error => {
    console.error((error as Error).message);
    process.exitCode = 1;
});
