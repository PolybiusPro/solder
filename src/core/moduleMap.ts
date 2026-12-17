// SPDX-License-Identifier: GPL-3.0-or-later

import type { ModuleMap } from "./types.ts";

export interface ResolvedModule {
    id: string;
    exportMap?: Record<string, string>;
}

export function resolveModule(map: ModuleMap, sourcePath: string): ResolvedModule | null {
    const entry = map.modules[sourcePath];
    if (!entry) return null;
    // A concatenated module's exports are private to its container.
    if (entry.id == null) return entry.concatenatedInto == null ? null : { id: String(entry.concatenatedInto) };
    return entry.exportMap ? { id: String(entry.id), exportMap: entry.exportMap } : { id: String(entry.id) };
}

export function loadModuleMap(get: (url: string) => string): ModuleMap {
    const map = JSON.parse(get("/module-map.json")) as ModuleMap;
    const { version } = JSON.parse(get("/version.json")) as { version: string };
    if (map.build.version !== version) {
        throw new Error(`module map version ${map.build.version} does not match build version ${version}`);
    }
    return map;
}
