// SPDX-License-Identifier: GPL-3.0-or-later
// The settings and behaviour of Vencord's BetterFolders.

import type { Solder } from "../core/solder.ts";
import type { Plugin } from "../core/types.ts";
import { listeners, page, type Doc } from "./common.ts";
import { folderSidebar } from "./folderSidebar.ts";

const GUILD = "fluxer_app/src/features/guild/state";
const HOME = '[data-flx="app.sidebar-nav.fluxer-button.fluxer-button.select"]';
/** A server's icon in the list, in or outside a folder. */
const SERVER = "[data-guild-list-focus-item][data-guild-id]";

interface Item {
    type: string;
    folder?: { id: number | null };
    guilds?: { id: string }[];
}

export function betterFolders(getSolder: () => Solder, getDocument: Doc = page): Plugin {
    let poll: ReturnType<typeof setInterval> | undefined;
    let guild: string | null = null;
    let open: number[] | undefined;

    const sidebar = folderSidebar(getSolder, getDocument);
    const wants = (key: string) => getSolder().option?.("BetterFolders", key) === true;
    const folders = () => getSolder().find(`${GUILD}/GuildFolderExpanded.ts`, "default");

    function closeAllBut(store: any, keep?: number) {
        for (const id of [...store.expandedFolderIds]) if (id !== keep) store.toggleExpanded(id);
    }

    const list = (): Item[] => getSolder().find(`${GUILD}/GuildList.ts`, "default")?.getOrganizedGuildList() ?? [];

    function chosen(store: any, items: Item[], id: string | null, forceOpen: boolean) {
        const found = items.find(item => item.type === "folder" && item.guilds!.some(g => g.id === id));
        if (!found) {
            if (wants("closeAllFolders")) closeAllBut(store);
            return;
        }
        const folder = found.folder!.id ?? -1;
        if (store.isExpanded(folder) ? wants("closeServerFolder") : forceOpen) store.toggleExpanded(folder);
    }

    const clicks = listeners(getDocument, {
        click(event) {
            const store = folders();
            if (!store) return;
            if (wants("closeAllHomeButton") && event.target?.closest?.(HOME)) closeAllBut(store);
            // Choosing the server you are in changes nothing for tick() to see. It handles any other.
            const server = event.target?.closest?.(SERVER)?.getAttribute("data-guild-id");
            if (server && server === guild) chosen(store, list(), server, false);
        },
    });

    // Watched rather than hooked: the folder store's methods cannot be replaced.
    function tick() {
        const solder = getSolder();
        const store = folders();
        const selected = solder.find("fluxer_app/src/features/navigation/state/SelectedGuild.ts", "default");
        const items = list();
        if (!store || !selected || !items.length) return;

        const before: number[] = open ?? [...store.expandedFolderIds];
        const current: string | null = selected.selectedGuildId;
        if (current !== guild) {
            guild = current;
            chosen(store, items, current, wants("forceOpen"));
        }
        if (wants("closeOthers")) {
            const added = (store.expandedFolderIds as number[]).filter(id => !before.includes(id));
            // More than one at once is the saved state loading, not a click.
            if (added.length === 1) closeAllBut(store, added[0]);
        }
        open = [...store.expandedFolderIds];
    }

    return {
        name: "BetterFolders",
        description: "Shows open server folders in their own column, and opens and closes them for you.",
        enabledByDefault: true,
        options: {
            sidebar: { type: "boolean", label: "Show the servers of open folders in their own column (reload to apply)", default: true },
            sidebarAnim: { type: "boolean", label: "Animate the column", default: true },
            showFolderIcon: {
                type: "select",
                label: "Show the folder icon above its servers in the column",
                default: "always",
                choices: { never: "Never", always: "Always", multiple: "When more than one folder is open" },
            },
            keepIcons: { type: "boolean", label: "Keep the small server icons on a folder open in the column (reload to apply)", default: true },
            closeAllFolders: { type: "boolean", label: "Close all folders when selecting a server outside a folder, or the DMs", default: true },
            closeAllHomeButton: { type: "boolean", label: "Close all folders when clicking the home button", default: true },
            closeOthers: { type: "boolean", label: "Close other folders when opening a folder", default: true },
            closeServerFolder: { type: "boolean", label: "Close a folder when selecting a server in it", default: true },
            forceOpen: { type: "boolean", label: "Open a folder when switching to one of its servers", default: false },
        },
        patches: sidebar.patches,
        optionsChanged: sidebar.optionsChanged,
        start() {
            sidebar.start();
            clicks.start();
            poll = setInterval(tick, 100);
        },
        stop() {
            clearInterval(poll);
            clicks.stop();
            sidebar.stop();
            guild = null;
            open = undefined;
        },
    };
}
