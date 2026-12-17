// SPDX-License-Identifier: GPL-3.0-or-later

import type { Solder } from "../core/solder.ts";
import type { Plugin } from "../core/types.ts";

const RELATIONSHIPS = "fluxer_app/src/features/relationship/state/Relationships.ts";
const COMMANDS = "fluxer_app/src/features/relationship/commands/RelationshipCommands.ts";
const EVENT = "fluxer_app/src/features/relationship/events/RelationshipRemove.ts";
const TOASTS = "fluxer_app/src/features/ui/commands/ToastCommands.ts";
const FRIEND = 1;

export function relationshipNotifier(getSolder: () => Solder, notify?: (text: string) => void): Plugin {
    /** Users you removed or blocked yourself. */
    const own = new Set<string>();
    let active = false;

    const show =
        notify ??
        ((text: string) => {
            getSolder().find(TOASTS, "createToast")?.({ type: "success", children: text, timeout: 10_000 });
            if (getSolder().option("RelationshipNotifier", "desktop") && Notification.permission === "granted") {
                new Notification("Solder", { body: text });
            }
        });

    const remember = (original: any) =>
        function (this: unknown, userId: string, ...rest: unknown[]) {
            own.add(userId);
            return original.call(this, userId, ...rest);
        };

    return {
        name: "RelationshipNotifier",
        description: "Says when someone removes you from their friends while Fluxer is open.",
        enabledByDefault: true,
        options: { desktop: { type: "boolean", label: "Also send a desktop notification", default: true } },
        overrides: [
            { module: COMMANDS, exportName: "removeRelationship", wrap: remember },
            { module: COMMANDS, exportName: "blockUser", wrap: remember },
            {
                module: EVENT,
                exportName: "handleRelationshipRemove",
                wrap: original =>
                    function (this: unknown, data: { id: string }, ...rest: unknown[]) {
                        // Read before the original drops the relationship.
                        const found = getSolder().find(RELATIONSHIPS, "default")?.getRelationship(data.id);
                        const mine = own.delete(data.id);
                        if (active && !mine && found?.type === FRIEND) {
                            const { username, globalName } = found.user ?? {};
                            const name = username ? `${globalName || username} (@${username})` : "Someone";
                            show(`${name} removed you from their friends.`);
                        }
                        return original.call(this, data, ...rest);
                    },
            },
        ],
        start() {
            active = true;
        },
        stop() {
            active = false;
        },
    };
}
