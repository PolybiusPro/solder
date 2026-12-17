// SPDX-License-Identifier: GPL-3.0-or-later

import type { Plugin } from "../core/types.ts";

export function silentTyping(): Plugin {
    return {
        name: "SilentTyping",
        description: "Never tells anyone that you are typing.",
        patches: [
            {
                module: "fluxer_app/src/features/typing/rolling/TypingSendThrottle.ts",
                find: /async postTyping\([\w$]+\)\{/,
                replace: "$&return;",
            },
        ],
    };
}
