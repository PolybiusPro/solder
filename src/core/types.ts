// SPDX-License-Identifier: GPL-3.0-or-later

export interface ModuleEntry {
    id?: string | number;
    concatenatedInto?: string | number;
    exportMap?: Record<string, string>;
}

export interface ModuleMap {
    build: { version: string };
    modules: Record<string, ModuleEntry>;
}

export interface Patch {
    /** Source path as listed in module-map.json. */
    module: string;
    find: string | RegExp;
    replace: string;
}

export interface Override {
    module: string;
    /** Original export name, before minification. */
    exportName: string;
    wrap(original: any): any;
}

export type OptionDef = { label: string } & (
    | { type: "boolean"; default: boolean }
    | { type: "text"; default: string; multiline?: boolean; placeholder?: string }
    | { type: "number"; default: number; min: number; max: number }
    | { type: "select"; default: string; choices: Record<string, string> }
);

export interface Plugin {
    name: string;
    description: string;
    /** Always on, cannot be toggled. */
    required?: boolean;
    enabledByDefault?: boolean;
    /** Settings shown in the plugin's config window, read with solder.option(). */
    options?: Record<string, OptionDef>;
    optionsChanged?(): void;
    patches?: Patch[];
    overrides?: Override[];
    start?(): void;
    stop?(): void;
}
