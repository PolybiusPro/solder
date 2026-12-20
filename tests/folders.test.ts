import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import { betterFolders } from "../src/plugins/betterFolders.ts";

const HOME = '[data-flx="app.sidebar-nav.fluxer-button.fluxer-button.select"]';
const SERVER = "[data-guild-list-focus-item][data-guild-id]";
const BEHAVIOURS = ["closeAllFolders", "closeAllHomeButton", "closeOthers", "closeServerFolder", "forceOpen"];

function fakeDom() {
    let layout: { append(node: any): void } | null = null;
    let changed = () => {};
    const listeners: Record<string, (event: any) => void> = {};
    const added: any[] = [];
    const make = () => ({ id: "", textContent: "", isConnected: false, remove() { this.isConnected = false; } });
    const doc = {
        createElement: make,
        documentElement: { append: (node: any) => added.push(node) },
        querySelector: () => layout,
        addEventListener: (type: string, handler: (event: any) => void) => void (listeners[type] = handler),
        removeEventListener: (type: string) => void delete listeners[type],
        defaultView: {
            MutationObserver: class {
                constructor(callback: () => void) {
                    changed = callback;
                }
                observe() {}
                disconnect() {
                    changed = () => {};
                }
            },
        },
    } as unknown as Document;
    return {
        doc,
        added,
        css: () => added[0].textContent as string,
        click: (selector: string, id?: string) =>
            listeners.click?.({ target: { closest: (s: string) => (s === selector ? { getAttribute: () => id } : null) } }),
        mount() {
            const children: any[] = [];
            layout = { append: node => void (children.push(node), (node.isConnected = true)) };
            changed();
            return children;
        },
    };
}

/** Folder 1 holds servers a and b, folder 2 holds c, d is loose. Behaviours are off unless set. */
function running(t: TestContext, set: Record<string, unknown> = {}, expanded: number[] = []) {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const store = {
        expandedFolderIds: expanded,
        isExpanded(id: number) {
            return this.expandedFolderIds.includes(id);
        },
        toggleExpanded(id: number) {
            const at = this.expandedFolderIds.indexOf(id);
            if (at > -1) this.expandedFolderIds.splice(at, 1);
            else this.expandedFolderIds.push(id);
        },
    };
    const selected = { selectedGuildId: null as string | null };
    const items = [
        { type: "folder", folder: { id: 1 }, guilds: [{ id: "a" }, { id: "b" }] },
        { type: "folder", folder: { id: 2 }, guilds: [{ id: "c" }] },
        { type: "guild", guild: { id: "d" } },
    ];
    const list = { items, getOrganizedGuildList: () => list.items };
    const React = {
        Fragment: "fragment",
        createElement: (type: unknown, props: any, ...children: unknown[]) => ({ type, props, children }),
    };
    const reactDom = { createPortal: (node: unknown, target: unknown) => ({ node, target }) };
    const options: Record<string, unknown> = { ...Object.fromEntries(BEHAVIOURS.map(k => [k, false])), ...set };
    const solder = {
        find(path: string) {
            if (path.endsWith("GuildFolderExpanded.ts")) return store;
            if (path.endsWith("SelectedGuild.ts")) return selected;
            if (path.endsWith("GuildList.ts")) return list;
            if (path.includes("react-dom")) return reactDom;
            return React;
        },
        option: (_: string, key: string) => (key in options ? options[key] : plugin.options![key].default),
    } as unknown as Solder;
    const dom = fakeDom();
    const plugin = betterFolders(() => solder, () => dom.doc);
    plugin.start!();
    t.after(() => plugin.stop!());
    const tick = () => t.mock.timers.tick(100);
    tick();
    const visit = (id: string | null) => {
        selected.selectedGuildId = id;
        tick();
    };
    return { store, selected, list, dom, plugin, options, tick, visit };
}

test("has every setting of Vencord's BetterFolders", t => {
    const { plugin } = running(t);
    const defaults = Object.fromEntries(Object.entries(plugin.options!).map(([key, def]) => [key, def.default]));
    assert.deepEqual(defaults, {
        sidebar: true,
        sidebarAnim: true,
        showFolderIcon: "always",
        keepIcons: true,
        closeAllFolders: true,
        closeAllHomeButton: true,
        closeOthers: true,
        closeServerFolder: true,
        forceOpen: false,
    });
});

test("closeOthers: opening a folder closes the others", t => {
    const { store, tick } = running(t, { closeOthers: true });
    store.toggleExpanded(1);
    tick();
    store.toggleExpanded(2);
    tick();
    assert.deepEqual(store.expandedFolderIds, [2]);
});

test("without closeOthers several folders stay open", t => {
    const { store, tick } = running(t);
    store.toggleExpanded(1);
    tick();
    store.toggleExpanded(2);
    tick();
    assert.deepEqual(store.expandedFolderIds, [1, 2]);
});

test("forceOpen: switching to a server opens its folder", t => {
    const { store, visit } = running(t, { forceOpen: true });
    visit("b");
    assert.deepEqual(store.expandedFolderIds, [1]);
});

test("without forceOpen a visit opens nothing and closes no other folder", t => {
    const { store, visit } = running(t, { closeOthers: true }, [2]);
    visit("b");
    assert.deepEqual(store.expandedFolderIds, [2]);
});

test("forceOpen with closeOthers also closes the rest, even on the first server after launch", t => {
    const { store, selected, tick } = running(t, { forceOpen: true, closeOthers: true }, [2]);
    selected.selectedGuildId = "a";
    tick();
    assert.deepEqual(store.expandedFolderIds, [1]);
});

test("closeServerFolder: selecting a server in an open folder closes it", t => {
    const { store, visit } = running(t, { closeServerFolder: true, forceOpen: true }, [1]);
    visit("a");
    assert.deepEqual(store.expandedFolderIds, []);
});

test("closeServerFolder: clicking the server you are in closes its folder too", t => {
    const { store, dom, tick, visit } = running(t, { closeServerFolder: true, forceOpen: true });
    visit("a");
    store.expandedFolderIds = [1, 2];
    tick();
    dom.click(SERVER, "a");
    assert.deepEqual(store.expandedFolderIds, [2]);
    tick();
    assert.deepEqual(store.expandedFolderIds, [2], "and it stays closed");
    dom.click(SERVER, "a");
    assert.deepEqual(store.expandedFolderIds, [2], "a closed one is not opened");
});

test("closeServerFolder: clicking another server closes its folder once, not twice", t => {
    const { store, selected, dom, tick, visit } = running(t, { closeServerFolder: true });
    visit("a");
    store.expandedFolderIds = [2];
    tick();
    // Fluxer selects the server after the click, and a double click comes before the next look.
    dom.click(SERVER, "c");
    selected.selectedGuildId = "c";
    dom.click(SERVER, "c");
    tick();
    assert.deepEqual(store.expandedFolderIds, []);
});

test("without closeServerFolder clicking the server you are in leaves its folder open", t => {
    const { store, dom, tick, visit } = running(t, { forceOpen: true });
    visit("a");
    tick();
    dom.click(SERVER, "a");
    assert.deepEqual(store.expandedFolderIds, [1]);
});

test("closeAllFolders: clicking the loose server you are in closes every folder too", t => {
    const { store, options, dom, tick, visit } = running(t, { closeAllFolders: true });
    visit("d");
    store.expandedFolderIds = [1, 2];
    tick();
    options.closeAllFolders = false;
    dom.click(SERVER, "d");
    assert.deepEqual(store.expandedFolderIds, [1, 2]);
    options.closeAllFolders = true;
    dom.click(SERVER, "d");
    assert.deepEqual(store.expandedFolderIds, []);
});

test("closeAllFolders: a loose server or the DMs close every folder", t => {
    const { store, visit } = running(t, { closeAllFolders: true });
    for (const next of [null, "d"]) {
        visit("a");
        store.expandedFolderIds.push(1, 2);
        visit(next);
        assert.deepEqual(store.expandedFolderIds, []);
    }
});

test("without closeAllFolders they stay open", t => {
    const { store, visit } = running(t, {}, [1]);
    visit("d");
    assert.deepEqual(store.expandedFolderIds, [1]);
});

test("closeAllHomeButton: clicking home closes every folder, other clicks do not", t => {
    const { store, dom } = running(t, { closeAllHomeButton: true }, [1, 2]);
    dom.click("[data-elsewhere]");
    assert.deepEqual(store.expandedFolderIds, [1, 2]);
    dom.click(HOME);
    assert.deepEqual(store.expandedFolderIds, []);
});

test("without closeAllHomeButton the home button leaves folders alone", t => {
    const { store, dom } = running(t, {}, [1]);
    dom.click(HOME);
    assert.deepEqual(store.expandedFolderIds, [1]);
});

test("waits for the server list before acting on a visit", t => {
    const { store, list, tick, visit } = running(t, { forceOpen: true });
    const full = list.items;
    list.items = [];
    visit("c");
    list.items = full;
    tick();
    assert.deepEqual(store.expandedFolderIds, [2]);
});

test("several folders restored at once are left alone", t => {
    const { store, tick } = running(t, { closeOthers: true });
    store.expandedFolderIds.push(1, 2);
    tick();
    assert.deepEqual(store.expandedFolderIds, [1, 2]);
});

test("stops watching when disabled", t => {
    const { store, plugin, dom, tick } = running(t, { closeOthers: true, closeAllHomeButton: true });
    plugin.stop!();
    store.expandedFolderIds.push(1);
    tick();
    store.expandedFolderIds.push(2);
    tick();
    dom.click(HOME);
    assert.deepEqual(store.expandedFolderIds, [1, 2]);
});

// Cut from Fluxer's minified GuildsLayout bundle.
const FOLDER_ITEM =
    'let ie=(0,x.PA)(e=>{var t,a,s;let o,{folder:r,guilds:d,isSelected:u,isSortingList:c,onGuildDrop:p,guildNavigationIndexes:m,selectedGuildIndex:g,registerScrollTarget:f}=e,{i18n:h,_:x}=(0,_.uB)(),b=(0,ld.zy)(),v=nH.A.isExpanded(null==(t=r.id)?-1:t),[k,y]=(0,aR.Mk)();' +
    'return(0,l.jsx)(nX,{from:!eu&&n7,"data-flx":"app.sidebar-nav.guild-folder-item.render-expanded-guilds.expanded-guilds",...n4(eu,n7),children:d.map(eh)}):null})';
const FOLDER_ROW =
    'children:(0,l.jsx)(ie,{folder:t.folder,guilds:t.guilds,isSelected:e,isSortingList:x,onGuildDrop:ep,guildNavigationIndexes:y,selectedGuildIndex:el,registerScrollTarget:B.register,"data-flx":"app.guilds-layout.render-guild-navigation-row.guild-folder-item"})})';

test("the patches hook the folder item and its row", t => {
    const { plugin } = running(t);
    const { source, applied } = patchSource(FOLDER_ITEM + FOLDER_ROW, plugin.patches!);
    assert.equal(applied.length, 2);
    assert.ok(source.includes("v=(globalThis.SolderFolderExpanded||(x=>x))(nH.A.isExpanded(null==(t=r.id)?-1:t),e),"));
    assert.ok(source.includes("children:(globalThis.SolderFolderGuilds||(c=>c))(d.map(eh),e)}"));
    assert.ok(source.includes("children:(globalThis.SolderFolderRow||(0,l.jsx))(ie,{folder:t.folder,"));
});

const hooks = () => globalThis as any;
const ITEM = () => null;

test("an expanded folder is drawn again in the column, in list order", t => {
    const { dom } = running(t, {}, [2]);
    const [column] = dom.mount();
    const row = hooks().SolderFolderRow(ITEM, { folder: { id: 2 }, registerScrollTarget: () => {} });
    const [main, portal] = row.children;
    assert.equal(main.type, ITEM);
    assert.equal(main.props.solderColumn, "list");
    assert.equal(portal.target, column);
    assert.equal(portal.node.props.style.order, 1);
    const [copy] = portal.node.children;
    assert.equal(copy.type, ITEM);
    assert.equal(copy.props.solderColumn, "sidebar");
    assert.equal(copy.props.registerScrollTarget, undefined);
});

test("a closed folder is not drawn in the column", t => {
    running(t);
    assert.equal(hooks().SolderFolderRow(ITEM, { folder: { id: 1 } }).children[1], null);
});

const LIST = { solderColumn: "list" };
const SIDEBAR = { solderColumn: "sidebar" };

test("keepIcons: the main list keeps the closed look, the column is expanded", t => {
    running(t);
    assert.equal(hooks().SolderFolderExpanded(true, LIST), false);
    assert.equal(hooks().SolderFolderExpanded(true, SIDEBAR), true);
});

test("without keepIcons the main list shows the folder open but without its servers", t => {
    running(t, { keepIcons: false });
    assert.equal(hooks().SolderFolderExpanded(true, LIST), true);
    assert.equal(hooks().SolderFolderGuilds("servers", LIST), null);
    assert.equal(hooks().SolderFolderGuilds("servers", SIDEBAR), "servers");
});

test("a folder whose row was not hooked keeps its servers in place", t => {
    running(t);
    assert.equal(hooks().SolderFolderExpanded(true, {}), true);
    assert.equal(hooks().SolderFolderGuilds("servers", {}), "servers");
});

test("without the sidebar folders open in place", t => {
    const { dom } = running(t, { sidebar: false }, [1]);
    for (const name of ["SolderFolderRow", "SolderFolderExpanded", "SolderFolderGuilds"]) assert.equal(hooks()[name], undefined);
    assert.equal(dom.mount().length, 0);
});

test("showFolderIcon and sidebarAnim restyle the column as they change", t => {
    const { dom, options, plugin } = running(t);
    const restyle = (set: Record<string, unknown>) => {
        Object.assign(options, set);
        plugin.optionsChanged!();
        return dom.css();
    };
    const hidden = /#solder-folder-sidebar flx-app-guild-folder-item-toggle[^{]*\{display:none\}/;
    const hiddenWhenAlone = /#solder-folder-sidebar>:only-child flx-app-guild-folder-item-toggle[^{]*\{display:none\}/;
    const always = restyle({ showFolderIcon: "always" });
    assert.doesNotMatch(always, hidden);
    assert.doesNotMatch(always, hiddenWhenAlone);
    assert.match(always, /transition:grid-template-columns/);
    assert.match(restyle({ showFolderIcon: "never" }), hidden);
    assert.match(restyle({ showFolderIcon: "multiple" }), hiddenWhenAlone);
    assert.doesNotMatch(restyle({ sidebarAnim: false }), /transition/);
});

test("the sidebar joins the layout once it appears, and leaves when disabled", t => {
    const { dom, plugin } = running(t);
    const children = dom.mount();
    assert.equal(children.length, 1);
    dom.mount();
    plugin.stop!();
    assert.equal(children[0].isConnected, false);
    for (const name of ["SolderFolderRow", "SolderFolderExpanded", "SolderFolderGuilds"]) assert.equal(hooks()[name], undefined);
});
