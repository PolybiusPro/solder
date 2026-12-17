// SPDX-License-Identifier: GPL-3.0-or-later
// The Function.prototype.m trap is adapted from Vencord's src/webpack/patchWebpack.ts,
// Copyright (c) Vendicated and contributors.

type Wrap = (id: string, factory: Function) => Function;

export function installHook(wrap: Wrap, onRequire: (require: Function) => void): () => void {
    const define = (target: object, key: PropertyKey, value: unknown) =>
        Reflect.defineProperty(target, key, { configurable: true, enumerable: true, writable: true, value });
    const wrapped = (id: PropertyKey, value: unknown) =>
        typeof id === "string" && typeof value === "function" ? wrap(id, value) : value;

    Object.defineProperty(Function.prototype, "m", {
        configurable: true,
        set(this: Function, modules: Record<string, unknown>) {
            define(this, "m", modules);
            // Only the rspack require function creates { exports: {} } module records.
            if (!/exports:\s*\{\}/.test(String(this))) return;
            onRequire(this);
            for (const id in modules) modules[id] = wrapped(id, modules[id]);
            // Chunks loaded later add new keys, which land on this setter.
            Object.setPrototypeOf(
                modules,
                new Proxy(Object.prototype, {
                    set: (_target, id, value, receiver) => define(receiver, id, wrapped(id, value)),
                }),
            );
        },
    });

    return () => void Reflect.deleteProperty(Function.prototype, "m");
}
