// SPDX-License-Identifier: GPL-3.0-or-later

import { resolveModule } from "./moduleMap.ts";
import { compileFactory, patchSource } from "./patcher.ts";
import { createOptions, loadEnabled, saveEnabled, type SettingsStorage } from "./settings.ts";
import type { ModuleMap, Override, Patch, Plugin } from "./types.ts";

interface Options {
    map: ModuleMap | null;
    plugins: Plugin[];
    storage: SettingsStorage;
    warn(message: string): void;
}

interface PendingPatch {
    plugin: Plugin;
    patch: Patch;
}

interface PendingOverride {
    plugin: Plugin;
    override: Override;
    key: string;
}

export type Solder = ReturnType<typeof createSolder>;

export function createSolder({ map, plugins, storage, warn }: Options) {
    const enabled = loadEnabled(storage, plugins);
    const atLoad = new Set(enabled);
    const options = createOptions(storage, plugins);
    const errors: string[] = [];
    const unmatched = new Set<string>();
    const loaded = new Map<string, { exports: any }>();
    const patches = new Map<string, PendingPatch[]>();
    const overrides = new Map<string, PendingOverride[]>();

    function fail(context: string, error: unknown) {
        const message = `${context}: ${error instanceof Error ? error.message : String(error)}`;
        errors.push(message);
        warn(message);
    }

    function queue<T>(target: Map<string, T[]>, id: string, item: T) {
        const list = target.get(id);
        if (list) list.push(item);
        else target.set(id, [item]);
    }

    // Patches and overrides are fixed here: toggling them needs a reload.
    for (const plugin of map ? plugins.filter(p => enabled.has(p.name)) : []) {
        for (const patch of plugin.patches ?? []) {
            const resolved = resolveModule(map!, patch.module);
            if (resolved) queue(patches, resolved.id, { plugin, patch });
            else unmatched.add(`${plugin.name}: ${patch.module}`);
        }
        for (const override of plugin.overrides ?? []) {
            const resolved = resolveModule(map!, override.module);
            if (!resolved) unmatched.add(`${plugin.name}: ${override.module}`);
            else {
                const key = resolved.exportMap?.[override.exportName] ?? override.exportName;
                queue(overrides, resolved.id, { plugin, override, key });
            }
        }
    }

    function patched(id: string, factory: Function): Function {
        const pending = patches.get(id);
        if (!pending) return factory;
        try {
            const { source, applied } = patchSource(
                String(factory),
                pending.map(p => p.patch),
            );
            for (const { plugin, patch } of pending) {
                if (!applied.includes(patch)) unmatched.add(`${plugin.name}: ${patch.module}`);
            }
            return applied.length ? compileFactory(source) : factory;
        } catch (error) {
            fail(`patch for ${pending.map(p => p.plugin.name).join(", ")} in ${pending[0].patch.module}`, error);
            return factory;
        }
    }

    function wrapExport({ plugin, override }: PendingOverride, read: () => unknown): () => unknown {
        let last: { original: unknown; value: unknown } | undefined;
        return () => {
            const original = read();
            if (original === undefined) return original;
            if (!last || last.original !== original) {
                last = { original, value: original };
                try {
                    last.value = override.wrap(original);
                } catch (error) {
                    fail(`override by ${plugin.name} of ${override.exportName}`, error);
                }
            }
            return last.value;
        };
    }

    function withOverrides(require: any, pending: PendingOverride[], done: Set<PendingOverride>) {
        const define = (exports: object, getters?: Record<string, () => unknown>, values?: Record<string, unknown>) => {
            const nextGetters = { ...getters };
            const nextValues = { ...values };
            for (const item of pending) {
                if (Object.hasOwn(nextGetters, item.key)) {
                    nextGetters[item.key] = wrapExport(item, nextGetters[item.key]);
                } else if (Object.hasOwn(nextValues, item.key)) {
                    const value = nextValues[item.key];
                    nextValues[item.key] = wrapExport(item, () => value)();
                } else continue;
                done.add(item);
            }
            return require.d(exports, nextGetters, nextValues);
        };
        return new Proxy(require, {
            get: (target, key) => (key === "d" ? define : Reflect.get(target, key)),
        });
    }

    function wrapFactory(id: string, factory: Function): Function {
        if (!map) return factory;
        const run = patched(id, factory);
        return function (this: unknown, module: { exports: any }, exports: unknown, require: any) {
            const pending = overrides.get(id);
            const done = new Set<PendingOverride>();
            const req = pending ? withOverrides(require, pending, done) : require;
            loaded.set(id, module);
            try {
                run.call(this, module, exports, req);
            } catch (error) {
                if (run === factory) throw error;
                fail(`patched module ${id} threw`, error);
                module.exports = {};
                factory.call(module.exports, module, module.exports, req);
            }
            for (const item of pending ?? []) {
                if (!done.has(item)) {
                    unmatched.add(`${item.plugin.name}: ${item.override.module} (${item.override.exportName})`);
                }
            }
        };
    }

    function run(plugin: Plugin, hook: "start" | "stop" | "optionsChanged") {
        try {
            plugin[hook]?.();
        } catch (error) {
            fail(`${plugin.name} ${hook}`, error);
        }
    }

    return {
        plugins,
        errors,
        wrapFactory,
        unmatched: () => [...unmatched],
        /** Exports of a module that has already run. Never runs one. */
        find(sourcePath: string, exportName?: string): any {
            const resolved = map && resolveModule(map, sourcePath);
            const exports = resolved ? loaded.get(resolved.id)?.exports : undefined;
            if (exports === undefined || exportName === undefined) return exports;
            return exports[resolved!.exportMap?.[exportName] ?? exportName];
        },
        isEnabled: (name: string) => enabled.has(name),
        option: options.get,
        setOption(name: string, key: string, value: unknown) {
            options.set(name, key, value);
            const plugin = plugins.find(p => p.name === name);
            if (plugin && enabled.has(name)) run(plugin, "optionsChanged");
        },
        /** Plugins switched since load whose hooks only change on reload. */
        reloadNeeded: () =>
            plugins
                .filter(p => (p.patches?.length || p.overrides?.length) && atLoad.has(p.name) !== enabled.has(p.name))
                .map(p => p.name),
        setEnabled(name: string, on: boolean) {
            const plugin = plugins.find(p => p.name === name);
            if (!plugin || plugin.required || enabled.has(name) === on) return;
            if (on) enabled.add(name);
            else enabled.delete(name);
            saveEnabled(storage, plugins, enabled);
            run(plugin, on ? "start" : "stop");
        },
        startPlugins() {
            for (const plugin of plugins) if (enabled.has(plugin.name)) run(plugin, "start");
        },
    };
}
