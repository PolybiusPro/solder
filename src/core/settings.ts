// SPDX-License-Identifier: GPL-3.0-or-later

import type { OptionDef, Plugin } from "./types.ts";

const KEY = "solder:plugins";

export type SettingsStorage = Pick<Storage, "getItem" | "setItem">;

export function read(storage: SettingsStorage, key = KEY): Record<string, unknown> {
    try {
        const saved: unknown = JSON.parse(storage.getItem(key) ?? "{}");
        return saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

export function loadEnabled(storage: SettingsStorage, plugins: Plugin[]): Set<string> {
    const saved = read(storage);
    const enabled = plugins.filter(plugin => {
        if (plugin.required) return true;
        const choice = saved[plugin.name];
        return typeof choice === "boolean" ? choice : (plugin.enabledByDefault ?? false);
    });
    return new Set(enabled.map(plugin => plugin.name));
}

export function saveEnabled(storage: SettingsStorage, plugins: Plugin[], enabled: Set<string>): void {
    const choices = Object.fromEntries(plugins.map(plugin => [plugin.name, enabled.has(plugin.name)]));
    try {
        storage.setItem(KEY, JSON.stringify(choices));
    } catch {
        // Storage is full or blocked: the choice lasts until reload.
    }
}

const OPTIONS_KEY = "solder:options";

/** The value if it suits the option, otherwise the default. Numbers are kept in range. */
function fit(def: OptionDef, value: unknown): unknown {
    switch (def.type) {
        case "boolean":
            return typeof value === "boolean" ? value : def.default;
        case "text":
            return typeof value === "string" ? value : def.default;
        case "number":
            return typeof value === "number" && Number.isFinite(value) ? Math.min(def.max, Math.max(def.min, value)) : def.default;
        case "select":
            return typeof value === "string" && Object.hasOwn(def.choices, value) ? value : def.default;
    }
}

export function createOptions(storage: SettingsStorage, plugins: Plugin[]) {
    const saved = read(storage, OPTIONS_KEY) as Record<string, Record<string, unknown> | undefined>;
    const definition = (plugin: string, key: string) => plugins.find(p => p.name === plugin)?.options?.[key];

    return {
        get(plugin: string, key: string): any {
            const def = definition(plugin, key);
            return def && fit(def, saved[plugin]?.[key]);
        },
        set(plugin: string, key: string, value: unknown) {
            const def = definition(plugin, key);
            if (!def) return;
            saved[plugin] = { ...saved[plugin], [key]: fit(def, value) };
            try {
                storage.setItem(OPTIONS_KEY, JSON.stringify(saved));
            } catch {
                // Storage is full or blocked: the value lasts until reload.
            }
        },
    };
}
