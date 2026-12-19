// SPDX-License-Identifier: GPL-3.0-or-later
// The part of the Linux installer that runs as root: patches Fluxer, and has systemd do it again
// after every update.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { install, uninstall } from "./install.ts";
import { running } from "./linux.ts";

const NAME = "solder-repatch";

export interface System {
    /** Where the patcher is kept. Only root can change it, as root runs it. */
    lib: string;
    units: string;
    systemd: boolean;
    systemctl(...args: string[]): void;
}

export const SYSTEM: System = {
    lib: "/usr/local/lib/solder",
    units: "/etc/systemd/system",
    systemd: existsSync("/run/systemd/system"),
    systemctl: (...args) => void execFileSync("systemctl", args, { stdio: ["ignore", "ignore", "pipe"] }),
};

const unit = (kind: "path" | "service") => `${NAME}.${kind}`;
const percent = (text: string) => text.replaceAll("%", "%%");
const quote = (text: string) => `"${percent(text).replace(/["\\]/g, "\\$&")}"`;
/** In a command line systemd also puts in variables. */
const argument = (text: string) => quote(text).replaceAll("$", "$$$$");

export function unitFiles(dir: string, main: string, lib: string): Record<string, string> {
    return {
        [unit("path")]: `[Unit]
Description=Watch for Fluxer updates, which remove Solder

[Path]
PathChanged=${percent(join(dir, "resources", "app.asar"))}

[Install]
WantedBy=multi-user.target
`,
        [unit("service")]: `[Unit]
Description=Patch Fluxer with Solder again after an update
ConditionPathExists=${percent(join(dir, "fluxer"))}

[Service]
Environment=ELECTRON_RUN_AS_NODE=1
ExecStart=${argument(join(dir, "fluxer"))} ${argument(join(lib, "solder.mjs"))} repatch ${argument(dir)} ${argument(main)}
NoNewPrivileges=yes
PrivateNetwork=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=${quote(join(dir, "resources"))}

[Install]
WantedBy=multi-user.target
`,
    };
}

/** Whether nobody but root can change what the service would run as root. */
function rootOnly(...paths: string[]): boolean {
    return paths.every(path => {
        const { uid, mode } = statSync(path);
        return uid === 0 && (mode & 0o022) === 0;
    });
}

function removeService({ lib, units, systemd, systemctl }: System) {
    const present = (["path", "service"] as const).map(unit).filter(name => existsSync(join(units, name)));
    if (systemd && present.length) systemctl("disable", "--now", ...present);
    for (const name of present) rmSync(join(units, name));
    if (systemd && present.length) systemctl("daemon-reload");
    rmSync(lib, { recursive: true, force: true });
}

/** Returns whether Solder will survive updates of Fluxer. */
export function rootInstall(dir: string, main: string, patcher: string, system = SYSTEM, safe = rootOnly): boolean {
    if (/[\n\r]/.test(dir + main)) throw new Error("A folder name with a line break cannot be used.");
    if (running(dir)) throw new Error("Fluxer is running. Quit it from the tray first.");
    removeService(system);
    install(dir, main);
    const { lib, units, systemd, systemctl } = system;
    if (!systemd || !safe(dir, join(dir, "fluxer"))) return false;

    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "solder.mjs"), patcher);
    for (const [name, text] of Object.entries(unitFiles(dir, main, lib))) {
        writeFileSync(join(units, name), text);
        chmodSync(join(units, name), 0o644);
    }
    systemctl("daemon-reload");
    // Both start with the system, the service for updates made while it was shutting down.
    systemctl("enable", unit("service"));
    systemctl("enable", "--now", unit("path"));
    return true;
}

/** Without a folder, for when Fluxer is gone, only the service is removed. */
export function rootUninstall(dir: string | undefined, system = SYSTEM): void {
    if (dir && running(dir)) throw new Error("Fluxer is running. Quit it from the tray first.");
    removeService(system);
    if (dir) uninstall(dir);
}

export const serviceInstalled = ({ lib, units } = SYSTEM): boolean => existsSync(lib) || existsSync(join(units, unit("path")));
