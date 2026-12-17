// SPDX-License-Identifier: GPL-3.0-or-later
// Plugins that add to right-click menus.

import type { Plugin } from "../core/types.ts";
import { type Doc, type Get, menuItems, messageAt, MODULES, page, store, stylesheet } from "./common.ts";

export function viewRaw(getSolder: Get): Plugin {
    function copy(text: string) {
        void getSolder().find(MODULES.clipboard, "writeClipboardText")?.(text);
    }
    return {
        name: "ViewRaw",
        description: "Right-click a message to copy its markdown or its JSON.",
        overrides: [
            menuItems(getSolder, "ViewRaw", target => {
                const at = messageAt(target);
                const message = at && store(getSolder, MODULES.messages)?.getMessage(at.channelId, at.messageId);
                if (!message) return [];
                return [
                    { label: "Copy raw text", run: () => copy(message.content) },
                    { label: "Copy message JSON", run: () => copy(JSON.stringify(message.toJSON(), null, 2)) },
                ];
            }),
        ],
    };
}

export function hideAttachments(getSolder: Get, getDocument: Doc = page): Plugin {
    const hidden = new Set<string>();
    const css = () =>
        [...hidden]
            .map(id => {
                const row = `[data-message-id="${id}"]`;
                return `${row} [data-flx^="channel.embeds"],${row} [data-flx^="channel.message-attachments"]{display:none!important}`;
            })
            .join("\n");
    const sheet: Plugin = stylesheet(
        {
            name: "HideAttachments",
            description: "Right-click a message to hide its attachments and embeds, until you reload.",
            overrides: [
                menuItems(getSolder, "HideAttachments", target => {
                    const at = messageAt(target);
                    const message = at && store(getSolder, MODULES.messages)?.getMessage(at.channelId, at.messageId);
                    // Ids go into a selector, so only plain ones are accepted.
                    if (!at || !/^\d+$/.test(at.messageId)) return [];
                    if (!message?.attachments?.length && !message?.embeds?.length) return [];
                    const shown = !hidden.has(at.messageId);
                    return [
                        {
                            label: shown ? "Hide attachments" : "Show attachments",
                            run() {
                                if (shown) hidden.add(at.messageId);
                                else hidden.delete(at.messageId);
                                sheet.optionsChanged!();
                            },
                        },
                    ];
                }),
            ],
        },
        css,
        getDocument,
    );
    return sheet;
}

export function jumpToTop(getSolder: Get): Plugin {
    return {
        name: "JumpToTop",
        description: "Right-click a message to jump to the first one in the channel.",
        overrides: [
            menuItems(getSolder, "JumpToTop", target => {
                const at = messageAt(target);
                if (!at) return [];
                return [
                    {
                        label: "Jump to first message",
                        // The channel's own id is older than every message in it.
                        run: () =>
                            void getSolder().find(MODULES.messageCommands, "jumpToMessage")?.({
                                channelId: at.channelId,
                                messageId: at.channelId,
                            }),
                    },
                ];
            }),
        ],
    };
}

export function serverInfo(getSolder: Get, getDocument: Doc = page): Plugin {
    function show(guild: any) {
        const doc = getDocument();
        const make = (tag: string, text = "", style = "") => {
            const node = doc.createElement(tag) as any;
            node.textContent = text;
            if (style) node.style = style;
            return node;
        };
        const owner = store(getSolder, MODULES.users)?.getUser(guild.ownerId);
        const created = getSolder().find("packages/snowflake/src/SnowflakeUtils.ts", "extractTimestamp")?.(guild.id);
        const rows: [string, unknown][] = [
            ["Owner", owner ? `@${owner.username}` : guild.ownerId],
            ["Created", created === undefined ? undefined : new Date(created).toLocaleDateString(undefined, { dateStyle: "long" })],
            ["Members", guild.memberCount || undefined],
            ["Roles", guild.roles && Object.keys(guild.roles).length],
            ["ID", guild.id],
        ];
        const dialog = make("dialog", "", "margin:auto;background:var(--background-secondary);color:var(--text-primary);border:1px solid var(--border-color);border-radius:8px;padding:20px 24px;min-width:280px");
        const close = make("button", "Close", "margin-top:16px");
        close.addEventListener("click", () => dialog.close());
        dialog.addEventListener("close", () => dialog.remove());
        dialog.append(make("h2", guild.name, "margin:0 0 12px"));
        for (const [label, value] of rows) {
            if (value === undefined) continue;
            const row = make("div", "", "display:flex;justify-content:space-between;gap:24px;padding:3px 0");
            row.append(make("span", label, "opacity:.6"), make("span", String(value), "user-select:text"));
            dialog.append(row);
        }
        dialog.append(close);
        doc.body.append(dialog);
        dialog.showModal();
    }

    return {
        name: "ServerInfo",
        description: "Right-click a server to see its owner, age, member count and ID.",
        overrides: [
            menuItems(getSolder, "ServerInfo", target => {
                const node = target.closest("[data-guild-id]");
                if (!node || node.hasAttribute("data-user-id")) return [];
                const guild = store(getSolder, MODULES.guilds)?.getGuild(node.getAttribute("data-guild-id"));
                return guild ? [{ label: "Server info", run: () => show(guild) }] : [];
            }),
        ],
    };
}
