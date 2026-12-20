// SPDX-License-Identifier: GPL-3.0-or-later
// Pieces shared by the plugins: module paths and the few hooks they build on.

import type { Solder } from "../core/solder.ts";
import type { Override, Plugin } from "../core/types.ts";

export type Get = () => Solder;
export type Doc = () => Document;
export const page: Doc = () => document;

const FEATURES = "fluxer_app/src/features";
export const MODULES = {
    react: "npm/react/cjs/react.production.js",
    messageCommands: `${FEATURES}/messaging/commands/MessageCommands.tsx`,
    messages: `${FEATURES}/messaging/state/MessagingMessages.ts`,
    users: `${FEATURES}/user/state/Users.ts`,
    guilds: `${FEATURES}/guild/state/Guilds.ts`,
    members: `${FEATURES}/member/state/GuildMembers.ts`,
    menus: `${FEATURES}/ui/commands/ContextMenuCommands.ts`,
    menuItem: `${FEATURES}/ui/action_menu/MenuItem.tsx`,
    menuGroup: `${FEATURES}/ui/action_menu/MenuGroup.tsx`,
    toasts: `${FEATURES}/ui/commands/ToastCommands.ts`,
    clipboard: `${FEATURES}/ui/commands/TextCopyCommands.ts`,
    tooltip: `${FEATURES}/ui/tooltip/Tooltip.tsx`,
    windowBehavior: `${FEATURES}/ui/utils/DesktopWindowBehaviorUtils.ts`,
    persistence: `${FEATURES}/platform/utils/MobXPersistence.ts`,
    username: `${FEATURES}/channel/components/MessageUsername.tsx`,
};

export function store(getSolder: Get, path: string): any {
    return getSolder().find(path, "default");
}

export function announce(getSolder: Get, text: string) {
    getSolder().find(MODULES.toasts, "createToast")?.({ type: "success", children: text, timeout: 10_000 });
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification("Solder", { body: text });
    }
}

/** Changes what is sent: new messages, their instant preview and edits. */
export function outgoing(getSolder: Get, name: string, change: (content: string) => string): Override[] {
    const apply = (content: unknown) =>
        typeof content === "string" && getSolder().isEnabled(name) ? change(content) : content;
    const module = MODULES.messageCommands;
    return [
        {
            module,
            exportName: "send",
            wrap: original => (channel: string, params: any) => original(channel, { ...params, content: apply(params.content) }),
        },
        {
            module,
            exportName: "createOptimistic",
            wrap: original => (channel: string, message: any) =>
                original(channel, { ...message, content: apply(message.content) }),
        },
        {
            module,
            exportName: "edit",
            wrap: original => (channel: string, id: string, content: unknown, ...rest: unknown[]) =>
                original(channel, id, apply(content), ...rest),
        },
    ];
}

export interface MenuItem {
    label: string;
    run(): void;
}

/** Appends items to whichever right-click menu opens over a matching element. */
export function menuItems(getSolder: Get, name: string, items: (target: any) => MenuItem[]): Override {
    return {
        module: MODULES.menus,
        exportName: "openFromEvent",
        wrap: original =>
            function (this: unknown, event: any, render: (props: any) => unknown, ...rest: unknown[]) {
                const solder = getSolder();
                const found = event?.target?.closest && solder.isEnabled(name) ? items(event.target) : [];
                const React = solder.find(MODULES.react);
                const Item = solder.find(MODULES.menuItem, "MenuItem");
                const Group = solder.find(MODULES.menuGroup, "MenuGroup");
                if (!found.length || !React || !Item || !Group) return original.call(this, event, render, ...rest);
                const h = React.createElement;
                const extended = (props: any) =>
                    h(
                        React.Fragment,
                        null,
                        render(props),
                        h(
                            Group,
                            null,
                            found.map(item =>
                                h(
                                    Item,
                                    {
                                        key: item.label,
                                        onClick: () => {
                                            item.run();
                                            props.onClose();
                                        },
                                    },
                                    item.label,
                                ),
                            ),
                        ),
                    );
                return original.call(this, event, extended, ...rest);
            },
    };
}

export function messageAt(target: any): { channelId: string; messageId: string } | undefined {
    const row = target.closest?.("[data-message-id][data-channel-id]");
    return row
        ? { channelId: row.getAttribute("data-channel-id"), messageId: row.getAttribute("data-message-id") }
        : undefined;
}

/** A plugin that is nothing but a stylesheet, rebuilt when its options change. */
export function stylesheet(info: Omit<Plugin, "start" | "stop">, css: () => string, getDocument: Doc): Plugin {
    let style: HTMLStyleElement | undefined;
    return {
        ...info,
        start() {
            const doc = getDocument();
            style = doc.createElement("style");
            style.textContent = css();
            doc.documentElement.append(style);
        },
        stop() {
            style?.remove();
            style = undefined;
        },
        optionsChanged() {
            if (style) style.textContent = css();
        },
    };
}

/** Page-wide listeners, in the capture phase so that they run before Fluxer's. */
export function listeners(getDocument: Doc, handlers: Record<string, (event: any) => void>) {
    let doc: Document | undefined;
    return {
        start() {
            doc = getDocument();
            for (const [type, handler] of Object.entries(handlers)) doc.addEventListener(type, handler, true);
        },
        stop() {
            for (const [type, handler] of Object.entries(handlers)) doc?.removeEventListener(type, handler, true);
        },
    };
}
