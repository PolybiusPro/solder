// SPDX-License-Identifier: GPL-3.0-or-later
// Kept in memory only: nothing is written to disk or sent anywhere.

import type { Solder } from "../core/solder.ts";
import type { Plugin } from "../core/types.ts";

const MESSAGING = "fluxer_app/src/features/messaging";
const LIST = `${MESSAGING}/state/ChannelMessages.ts`;
const LIMIT = 500;

interface Entry {
    deleted?: boolean;
    before: string[];
}

function cssString(text: string): string {
    return `"${text.replace(/[\\"]/g, "\\$&").replace(/\r\n|[\r\n\f]/g, "\\a ")}"`;
}

export function messageLogger(getSolder: () => Solder, getDocument: () => Document = () => document): Plugin {
    const log = new Map<string, Entry>();
    let style: HTMLStyleElement | undefined;

    function render() {
        if (!style) return;
        style.textContent = [...log]
            .map(([id, { deleted, before }]) => {
                const row = `[data-message-id="${id}"]`;
                const mark = deleted ? `${row}{background:rgba(242,63,67,.14)!important}` : "";
                const history = before.length
                    ? `${row}::after{content:${cssString(before.map(text => `before: ${text}`).join("\n"))};display:block;white-space:pre-wrap;opacity:.55;font-size:12px;padding-left:72px}`
                    : "";
                return mark + history;
            })
            .join("\n");
    }

    function entry(id: string): Entry | undefined {
        // Ids go into a selector, so only plain ones are accepted.
        if (!/^\d+$/.test(id)) return undefined;
        let found = log.get(id);
        if (!found) {
            found = { before: [] };
            log.set(id, found);
            if (log.size > LIMIT) log.delete(log.keys().next().value!);
        }
        return found;
    }

    const wanted = (kind: "deletes" | "edits", message: any) =>
        getSolder().option?.("MessageLogger", kind) !== false &&
        !(message?.author?.bot && getSolder().option?.("MessageLogger", "ignoreBots"));

    const cached = (channel: string, id: string) => getSolder().find(LIST, "ChannelMessages")?.get(channel)?.get(id);

    return {
        name: "MessageLogger",
        description: "Keeps other people's deleted messages (marked red) and the old text of edits, until you reload.",
        options: {
            deletes: { type: "boolean", label: "Keep deleted messages", default: true },
            edits: { type: "boolean", label: "Keep the text before an edit", default: true },
            ignoreBots: { type: "boolean", label: "Ignore bots", default: false },
        },
        overrides: [
            {
                // Everything else about a delete still happens: only the row stays.
                module: LIST,
                exportName: "ChannelMessages",
                wrap(list) {
                    const remove = list.prototype.remove;
                    list.prototype.remove = function (this: unknown, id: string) {
                        return log.get(id)?.deleted ? this : remove.call(this, id);
                    };
                    return list;
                },
            },
            {
                module: `${MESSAGING}/events/MessageDelete.ts`,
                exportName: "handleMessageDelete",
                wrap: original =>
                    function (this: unknown, data: { id: string; channel_id: string }, ...rest: unknown[]) {
                        const message = style && cached(data.channel_id, data.id);
                        const kept = message && !message.isCurrentUserAuthor() && wanted("deletes", message) ? entry(data.id) : undefined;
                        if (kept) {
                            kept.deleted = true;
                            render();
                        }
                        return original.call(this, data, ...rest);
                    },
            },
            {
                module: `${MESSAGING}/events/MessageUpdate.ts`,
                exportName: "handleMessageUpdate",
                wrap: original =>
                    function (this: unknown, data: { id: string; channel_id: string; content?: string }, ...rest: unknown[]) {
                        const message = style && cached(data.channel_id, data.id);
                        const old = message?.content;
                        if (old && data.content !== undefined && old !== data.content && wanted("edits", message)) {
                            entry(data.id)?.before.push(old);
                            render();
                        }
                        return original.call(this, data, ...rest);
                    },
            },
        ],
        start() {
            const doc = getDocument();
            style = doc.createElement("style");
            doc.documentElement.append(style);
        },
        stop() {
            style?.remove();
            style = undefined;
            log.clear();
        },
    };
}
