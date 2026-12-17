// SPDX-License-Identifier: GPL-3.0-or-later
// Runs in Fluxer's page before any of its own scripts.

import { createPlugins } from "../plugins/index.ts";
import { installHook } from "./hook.ts";
import { loadModuleMap } from "./moduleMap.ts";
import type { SettingsStorage } from "./settings.ts";
import { createSolder, type Solder } from "./solder.ts";
import type { ModuleMap } from "./types.ts";

const warn = (message: string) => console.warn(`[Solder] ${message}`);

// Synchronous on purpose: the map is needed before the first module registers.
function get(url: string): string {
    const request = new XMLHttpRequest();
    request.open("GET", url, false);
    request.send();
    if (request.status !== 200) throw new Error(`${url} returned ${request.status}`);
    return request.responseText;
}

function getStorage(): SettingsStorage {
    try {
        return window.localStorage;
    } catch {
        return { getItem: () => null, setItem: () => {} };
    }
}

function main() {
    let map: ModuleMap | null = null;
    let mapError: string | undefined;
    try {
        map = loadModuleMap(get);
    } catch (error) {
        mapError = `patches are off: ${error instanceof Error ? error.message : String(error)}`;
        warn(mapError);
    }

    const storage = getStorage();
    const solder: Solder = createSolder({
        map,
        plugins: createPlugins(() => solder),
        storage,
        warn,
    });
    if (mapError) solder.errors.push(mapError);

    let appRequire: Function | undefined;
    installHook(solder.wrapFactory, require => (appRequire ??= require));
    Object.assign(window, { Solder: Object.defineProperty(solder, "require", { get: () => appRequire }) });

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => solder.startPlugins(), { once: true });
    else solder.startPlugins();
}

// The launcher's script also runs in embedded frames, which must be left alone.
if (window === window.top && location.protocol === "fluxer-app:") main();
