// SPDX-License-Identifier: GPL-3.0-or-later

import type { Plugin } from "../core/types.ts";

export function solderedTitle(getDocument: () => Document = () => document): Plugin {
    let style: HTMLStyleElement | undefined;
    return {
        name: "SolderedTitle",
        description: 'Writes "soldered" in the title bar. Proves that patching works.',
        enabledByDefault: false,
        patches: [
            {
                module: "fluxer_app/src/features/app/components/layout/NativeTitlebar.tsx",
                find: '"app.native-titlebar.left"',
                replace: '"app.native-titlebar.left","data-solder":"on"',
            },
        ],
        start() {
            const doc = getDocument();
            style = doc.createElement("style");
            style.textContent = '[data-solder]::after { content: "soldered"; margin-left: 8px; font-size: 11px; opacity: 0.6; }';
            doc.documentElement.append(style);
        },
        stop() {
            style?.remove();
            style = undefined;
        },
    };
}
