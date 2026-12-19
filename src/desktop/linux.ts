// SPDX-License-Identifier: GPL-3.0-or-later
// Where Fluxer is on Linux, and what is running.

import { accessSync, constants, existsSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Deb and rpm, Fluxer's pacman package, the AUR and CachyOS. */
const FOLDERS = ["/opt/Fluxer", "/opt/fluxer", "/opt/fluxer-bin", "/usr/lib/fluxer"];
const PACKAGE_MANAGERS = new Set(["pacman", "dpkg", "apt", "apt-get", "rpm", "dnf", "dnf5", "yum", "zypper"]);

/** The full path of a command, looked for in PATH. */
export function which(name: string, path = process.env.PATH ?? ""): string | undefined {
    return path
        .split(":")
        .filter(folder => folder.startsWith("/"))
        .map(folder => join(folder, name))
        .find(file => {
            try {
                accessSync(file, constants.X_OK);
                return true;
            } catch {
                return false;
            }
        });
}

export function findFluxer(path = process.env.PATH, folders = FOLDERS): string | undefined {
    const command = which("fluxer", path);
    const candidates = [...(command ? [dirname(realpathSync(command))] : []), ...folders];
    return candidates.find(dir => existsSync(join(dir, "resources", "app.asar")));
}

function processes(proc: string): string[] {
    return readdirSync(proc).filter(name => /^\d+$/.test(name) && Number(name) !== process.pid);
}

/** Whether Fluxer runs from this folder. Others' processes are only seen as root. */
export function running(dir: string, proc = "/proc"): boolean {
    const binary = join(resolve(dir), "fluxer");
    return processes(proc).some(pid => {
        try {
            // An update that replaces a running program leaves it marked as deleted.
            if (readlinkSync(join(proc, pid, "exe")).replace(/ \(deleted\)$/, "") !== binary) return false;
            // The service that patches after updates is Fluxer too, as Node.
            return readFileSync(join(proc, pid, "cmdline"), "utf8").split("\0")[2] !== "repatch";
        } catch {
            return false;
        }
    });
}

export function packagesChanging(proc = "/proc"): boolean {
    return processes(proc).some(pid => {
        try {
            return PACKAGE_MANAGERS.has(readFileSync(join(proc, pid, "comm"), "utf8").trim());
        } catch {
            return false;
        }
    });
}
