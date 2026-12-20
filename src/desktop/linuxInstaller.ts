// SPDX-License-Identifier: GPL-3.0-or-later
// Entry point of the installer that install.sh fetches: this and Solder's files inside a copy of Node.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { getAsset } from "node:sea";

import { findFluxer, running, which } from "./linux.ts";
import { linuxSetup } from "./linuxSetup.ts";
import { rootInstall, rootUninstall, serviceInstalled } from "./service.ts";

const ROOT = "as-root";
const FLATPAKS = ["/var/lib/flatpak/app", join(homedir(), ".local/share/flatpak/app")];

const asset = (name: string) => getAsset(name, "utf8");

function asRoot(...args: string[]) {
    const tool = ["sudo", "doas", "run0", "pkexec"].map(name => which(name)).find(Boolean);
    if (!tool) throw new Error("Root is needed, but there is no sudo, doas, run0 or pkexec.");
    const { status, error } = spawnSync(tool, [process.execPath, ROOT, ...args], { stdio: "inherit" });
    if (error) throw error;
    // Whatever went wrong has been said by then.
    if (status !== 0) throw new Error("Solder was not changed as root, so this stopped.");
}

function root([command, dir, main]: string[]) {
    // Root's own may keep the units from being read.
    process.umask(0o022);
    if (command === "uninstall") return rootUninstall(dir);
    if (command !== "install" || !dir || !main) throw new Error("unknown root command");
    console.log(
        rootInstall(dir, main, asset("solder.mjs"))
            ? "Solder will be put back by itself after Fluxer updates."
            : "Run this again whenever Fluxer is updated, as an update removes Solder.",
    );
}

const [command, folder] = process.argv.slice(2);
try {
    if (command === ROOT) root(process.argv.slice(3));
    else {
        const data = process.env.XDG_DATA_HOME;
        linuxSetup(
            {
                uid: process.getuid!(),
                dir: folder ? resolve(folder) : findFluxer(),
                flatpak: FLATPAKS.some(path => existsSync(path) && readdirSync(path).some(name => /fluxer/i.test(name))),
                home: join(data?.startsWith("/") ? data : join(homedir(), ".local/share"), "solder"),
                // Root runs a copy of solder.mjs. This one is for comparing and updating that (see updater.ts).
                files: Object.fromEntries(["main.mjs", "preload.cjs", "solder.mjs"].map(name => [name, asset(name)])),
                writable(dir) {
                    try {
                        accessSync(join(dir, "resources"), constants.W_OK);
                        return true;
                    } catch {
                        return false;
                    }
                },
                running,
                serviceInstalled,
                asRoot,
                say: text => console.log(text),
            },
            command,
        );
    }
} catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
}
