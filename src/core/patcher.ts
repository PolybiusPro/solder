// SPDX-License-Identifier: GPL-3.0-or-later

import type { Patch } from "./types.ts";

export function patchSource(source: string, patches: Patch[]): { source: string; applied: Patch[] } {
    const applied: Patch[] = [];
    for (const patch of patches) {
        const { find, replace } = patch;
        if (typeof find === "string") {
            if (!source.includes(find)) continue;
            source = source.split(find).join(replace);
        } else {
            if (source.search(find) === -1) continue;
            source = source.replace(find, replace);
        }
        applied.push(patch);
    }
    return { source, applied };
}

/** Turns the text of a module factory back into a function. Needs eval. */
export function compileFactory(source: string): Function {
    try {
        return (0, eval)(`(${source})`);
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // Method shorthand, "123(e,t,n){...}", only parses inside an object.
        return Object.values((0, eval)(`({${source}})`) as Record<string, Function>)[0];
    }
}
