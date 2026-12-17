// SPDX-License-Identifier: GPL-3.0-or-later
// BetterFolders' sidebar: every open folder is drawn a second time, in a column of its own.

import type { Solder } from "../core/solder.ts";
import type { Patch } from "../core/types.ts";

const GUILD = "fluxer_app/src/features/guild/state";
const ITEM = "fluxer_app/src/features/app/components/layout/sidebar_nav/GuildFolderItem.tsx";
const LIST = "fluxer_app/src/features/app/components/layout/GuildsLayout.tsx";
const REACT = "npm/react/cjs/react.production.js";
const REACT_DOM = "npm/react-dom/cjs/react-dom.production.js";

const ID = "solder-folder-sidebar";
const LAYOUT = '[data-flx="app.guilds-layout.guilds-layout"]';
const NARROW = ':is([class*="Fullscreen"],[class*="ContainerMobile"])';
const HOST = `${LAYOUT}:not(${NARROW}):has(>#${ID})`;
const FILLED = `${LAYOUT}:not(${NARROW}):has(>#${ID}:not(:empty))`;
const WIDTH = "var(--layout-guild-list-width)";
const HEADER = ["flx-app-guild-folder-item-toggle", "flx-app-guild-folder-backdrop"];

function css(showFolderIcon: string, animate: boolean): string {
    const hide = (folder: string) => `${HEADER.map(part => `${folder} ${part}`).join(",")}{display:none}`;
    return [
        // Always three columns, so that the middle one can grow from nothing.
        `${HOST}{grid-template-columns:${WIDTH} 0px minmax(0,1fr)!important}`,
        `${FILLED}{grid-template-columns:${WIDTH} ${WIDTH} minmax(0,1fr)!important}`,
        `${HOST}>[data-flx="app.guilds-layout.content-container"]{grid-area:1/3!important}`,
        `${FILLED}>[class*="userAreaWrapper"]{width:calc(2 * ${WIDTH} + var(--layout-sidebar-width) + .0625rem)!important}`,
        `#${ID}{grid-area:1/2;display:flex;flex-direction:column;gap:var(--guild-list-item-gap);min-width:0;min-height:0;overflow:hidden auto;scrollbar-width:none;padding:var(--spacing-1) 0 calc(var(--layout-user-area-overlay-height,0px) + var(--spacing-2))}`,
        `#${ID}:empty,${LAYOUT}${NARROW}>#${ID}{display:none}`,
        animate ? `${HOST}{transition:grid-template-columns .2s ease}` : "",
        animate ? `${HOST}>[class*="userAreaWrapper"]{transition:width .2s ease}` : "",
        showFolderIcon === "never" ? hide(`#${ID}`) : "",
        showFolderIcon === "multiple" ? hide(`#${ID}>:only-child`) : "",
    ].join("\n");
}

const PATCHES: Patch[] = [
    {
        // One patch for both spots in the folder item, so that they cannot apply separately.
        module: ITEM,
        find: /(\{folder:([\w$]+),guilds:[\w$]+,isSelected:[\w$]+,[^{}]*\}=([\w$]+),[\s\S]*?=)([\w$]+\.[\w$]+\.isExpanded\(null==\([\w$]+=\2\.id\)\?-1:[\w$]+\))([\s\S]*?"app\.sidebar-nav\.guild-folder-item\.render-expanded-guilds\.expanded-guilds"[\s\S]{0,80}?children:)([\w$]+\.map\([\w$]+\))/,
        replace: "$1(globalThis.SolderFolderExpanded||(x=>x))($4,$3)$5(globalThis.SolderFolderGuilds||(c=>c))($6,$3)",
    },
    {
        module: LIST,
        find: /(\(0,[\w$]+\.jsx\))\(([\w$]+),(\{folder:[^{}]*"data-flx":"app\.guilds-layout\.render-guild-navigation-row\.guild-folder-item"\})\)/,
        replace: "(globalThis.SolderFolderRow||$1)($2,$3)",
    },
];

export function folderSidebar(getSolder: () => Solder, getDocument: () => Document) {
    const option = (key: string) => getSolder().option?.("BetterFolders", key);
    const hooks = globalThis as any;
    let added: { remove(): void }[] = [];
    let style: HTMLStyleElement | undefined;

    const styles = () => css(option("showFolderIcon"), option("sidebarAnim"));

    return {
        patches: PATCHES,
        start() {
            if (!option("sidebar")) return;
            // Read once: folders already drawn would not follow a change.
            const keepIcons = option("keepIcons");
            const doc = getDocument();
            style = doc.createElement("style");
            style.textContent = styles();
            doc.documentElement.append(style);

            // Kept while detached, so that folders drawn before the layout exists still land in it.
            const column = doc.createElement("div");
            column.id = ID;
            const attach = () => {
                if (!column.isConnected) doc.querySelector(LAYOUT)?.append(column);
            };
            const observer = new (doc.defaultView as any).MutationObserver(attach);
            observer.observe(doc.documentElement, { childList: true, subtree: true });
            attach();

            // The row tags its two copies of a folder, and the folder item behaves by tag.
            hooks.SolderFolderRow = (Item: unknown, props: any) => {
                const solder = getSolder();
                const React = solder.find(REACT);
                const h = React.createElement;
                const id = props.folder.id ?? -1;
                let copy = null;
                if (solder.find(`${GUILD}/GuildFolderExpanded.ts`, "default")?.isExpanded(id)) {
                    const items: any[] = solder.find(`${GUILD}/GuildList.ts`, "default")?.getOrganizedGuildList() ?? [];
                    // Portals mount in the order they open, so the list's order is set in CSS.
                    const order = items.findIndex(item => item.type === "folder" && (item.folder.id ?? -1) === id);
                    // The main list keeps the scroll targets: a second registration would replace them.
                    const second = h(Item, { ...props, solderColumn: "sidebar", registerScrollTarget: undefined });
                    copy = solder.find(REACT_DOM).createPortal(h("div", { style: { order } }, second), column);
                }
                return h(React.Fragment, null, h(Item, { ...props, solderColumn: "list" }), copy);
            };
            hooks.SolderFolderExpanded = (expanded: boolean, props: any) =>
                keepIcons && props.solderColumn === "list" ? false : expanded;
            hooks.SolderFolderGuilds = (guilds: unknown, props: any) => (props.solderColumn === "list" ? null : guilds);
            added = [style, column, { remove: () => observer.disconnect() }];
        },
        stop() {
            delete hooks.SolderFolderRow;
            delete hooks.SolderFolderExpanded;
            delete hooks.SolderFolderGuilds;
            for (const item of added.reverse()) item.remove();
            added = [];
            style = undefined;
        },
        optionsChanged() {
            if (style) style.textContent = styles();
        },
    };
}
