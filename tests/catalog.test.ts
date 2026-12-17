import assert from "node:assert/strict";
import { test } from "node:test";
import type { Solder } from "../src/core/solder.ts";
import { createSolder } from "../src/core/solder.ts";
import type { OptionDef, Override, Plugin } from "../src/core/types.ts";
import { keywordAlert, muteNewServers, voiceNarrator } from "../src/plugins/alerts.ts";
import {
    anonymiseFileNames,
    noReplyPing,
    sendTimestamps,
    silentSend,
    textReplace,
    unindent,
} from "../src/plugins/chat.ts";
import { messageClickActions, noMiddleClickPaste, revealAllSpoilers } from "../src/plugins/interaction.ts";
import { blurMedia, coloredNames, friendsOnline, noTypingAnimation } from "../src/plugins/looks.ts";
import { hideAttachments, jumpToTop, serverInfo, viewRaw } from "../src/plugins/menus.ts";

function memory() {
    const saved: Record<string, string> = {};
    return { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => void (saved[k] = v) };
}

const options: Record<string, OptionDef> = {
    flag: { type: "boolean", label: "Flag", default: true },
    name: { type: "text", label: "Name", default: "x" },
    size: { type: "number", label: "Size", default: 5, min: 1, max: 9 },
    kind: { type: "select", label: "Kind", default: "a", choices: { a: "A", b: "B" } },
};

test("options default, persist, reject bad values and tell the plugin", () => {
    let told = 0;
    const storage = memory();
    const make = () =>
        createSolder({ map: null, plugins: [{ name: "P", description: "", options, optionsChanged: () => void told++ }], storage, warn() {} });
    const solder = make();
    assert.deepEqual(["flag", "name", "size", "kind"].map(k => solder.option("P", k)), [true, "x", 5, "a"]);
    solder.setOption("P", "size", 99);
    solder.setOption("P", "kind", "zzz");
    solder.setOption("P", "flag", "yes");
    assert.deepEqual([solder.option("P", "size"), solder.option("P", "kind"), solder.option("P", "flag")], [9, "a", true]);
    solder.setOption("P", "name", "y");
    assert.equal(make().option("P", "name"), "y");
    assert.equal(told, 0, "disabled plugins are not told");
    solder.setEnabled("P", true);
    solder.setOption("P", "name", "z");
    assert.equal(told, 1);
});

test("only plugins that hook code ask for a reload", () => {
    const plugins: Plugin[] = [
        { name: "Css", description: "" },
        { name: "Hooked", description: "", overrides: [{ module: "m", exportName: "e", wrap: (x: unknown) => x }] },
    ];
    const solder = createSolder({ map: null, plugins, storage: memory(), warn() {} });
    solder.setEnabled("Css", true);
    assert.deepEqual(solder.reloadNeeded(), []);
    solder.setEnabled("Hooked", true);
    assert.deepEqual(solder.reloadNeeded(), ["Hooked"]);
    solder.setEnabled("Hooked", false);
    assert.deepEqual(solder.reloadNeeded(), []);
});

/** A Solder whose modules are picked by the end of their path. */
function fake(modules: Record<string, any>, set: Record<string, unknown> = {}, plugin?: Plugin) {
    const state = { on: true };
    const solder = {
        find(path: string, name?: string) {
            const key = Object.keys(modules).find(k => path.endsWith(k));
            const found = key ? modules[key] : undefined;
            return name === undefined ? found : found?.[name];
        },
        isEnabled: () => state.on,
        option: (_: string, key: string) => (key in set ? set[key] : plugin?.options?.[key]?.default),
    } as unknown as Solder;
    return { solder, state };
}

function build(factory: (get: () => Solder) => Plugin, modules: Record<string, any> = {}, set: Record<string, unknown> = {}) {
    let solder!: Solder;
    const plugin = factory(() => solder);
    const made = fake(modules, set, plugin);
    solder = made.solder;
    return { plugin, state: made.state };
}

const hook = (plugin: Plugin, exportName: string): Override => plugin.overrides!.find(o => o.exportName === exportName)!;

function sent(plugin: Plugin, content: string, flags = 0) {
    let out: any;
    hook(plugin, "send").wrap((_: string, params: unknown) => (out = params))("c", { content, flags });
    return out;
}

test("TextReplace rewrites outgoing text but not code, and stops when disabled", () => {
    const { plugin, state } = build(textReplace, {}, { rules: "brb => be right back\nfoo=>bar\nbroken" });
    assert.equal(sent(plugin, "brb `brb` foo ```brb```").content, "be right back `brb` bar ```brb```");
    let shown: any;
    const message = { content: "brb" };
    hook(plugin, "createOptimistic").wrap((_: string, m: unknown) => (shown = m))("c", message);
    assert.deepEqual([shown.content, message.content], ["be right back", "brb"]);
    let edited: unknown;
    hook(plugin, "edit").wrap((_c: string, _m: string, content: unknown) => (edited = content))("c", "m", "brb");
    assert.equal(edited, "be right back");
    state.on = false;
    assert.equal(sent(plugin, "brb").content, "brb");
});

test("Unindent trims the shared indent inside code blocks only", () => {
    const { plugin } = build(unindent);
    assert.equal(sent(plugin, "  hi\n```js\n    a\n      b\n```").content, "  hi\n```js\na\n  b\n```");
});

test("SendTimestamps turns {time} and {in} into Fluxer timestamps", () => {
    const { plugin } = build(sendTimestamps);
    const now = new Date(2026, 0, 2, 9, 0, 0);
    const realNow = Date.now;
    Date.now = () => now.getTime();
    try {
        const at = Math.floor(new Date(2026, 0, 2, 18, 30).getTime() / 1000);
        const later = Math.floor(now.getTime() / 1000) + 5400;
        assert.equal(sent(plugin, "at {time:18:30}, {in:1h30m}, {time:99:99}").content, `at <t:${at}:t>, <t:${later}:R>, {time:99:99}`);
    } finally {
        Date.now = realNow;
    }
});

test("SilentSend adds the suppress-notifications flag", () => {
    const { plugin } = build(silentSend);
    assert.equal(sent(plugin, "x", 4).flags, 4 | 4096);
});

test("NoReplyPing starts replies with the ping off", () => {
    const { plugin, state } = build(noReplyPing);
    let got: unknown;
    const start = hook(plugin, "startReply").wrap((_c: string, _m: string, ping: boolean) => (got = ping));
    start("c", "m", true);
    assert.equal(got, false);
    state.on = false;
    start("c", "m", true);
    assert.equal(got, true);
});

test("AnonymiseFileNames renames uploads, keeping extension and spoiler mark", async () => {
    const { plugin } = build(anonymiseFileNames);
    const names: string[] = [];
    const upload = {
        async addFiles(_: string, files: File[]) {
            names.push(...files.map(f => f.name));
        },
        async createAndStartUploads() {},
    };
    hook(plugin, "CloudUpload").wrap(upload);
    await upload.addFiles("c", [new File(["a"], "holiday.JPG"), new File(["b"], "SPOILER_secret.tar.gz"), new File(["c"], "noext")]);
    assert.match(names[0], /^[a-z0-9]{8}\.JPG$/);
    assert.match(names[1], /^SPOILER_[a-z0-9]{8}\.gz$/);
    assert.match(names[2], /^[a-z0-9]{8}$/);
});

const h = (type: any, props: any, ...children: any[]) => ({ type, props: { ...props, children } });
const REACT = { createElement: h, Fragment: "fragment" };

/** An element matching the selectors given, each with its own attributes. */
function target(matches: Record<string, Record<string, string>>) {
    return {
        closest(selector: string) {
            const attributes = matches[selector];
            return attributes
                ? { getAttribute: (n: string) => attributes[n] ?? null, hasAttribute: (n: string) => n in attributes }
                : null;
        },
    };
}

const ROW = "[data-message-id][data-channel-id]";
const onMessage = target({ [ROW]: { "data-message-id": "5", "data-channel-id": "9" } });

function menu(factory: (get: () => Solder) => Plugin, modules: Record<string, any>, on: unknown) {
    const { plugin } = build(factory, {
        "react.production.js": REACT,
        "MenuItem.tsx": { MenuItem: "item" },
        "MenuGroup.tsx": { MenuGroup: "group" },
        ...modules,
    });
    let render: any;
    const open = hook(plugin, "openFromEvent").wrap((_e: unknown, r: unknown) => (render = r));
    const original = () => "original";
    open({ target: on }, original);
    if (render === original) return [];
    const tree = render({ onClose() {} });
    assert.equal(tree.props.children[0], "original");
    return tree.props.children[1].props.children.flat().map((item: any) => ({ label: item.props.children[0], run: item.props.onClick }));
}

const message = { content: "**hi**", attachments: [{}], embeds: [], toJSON: () => ({ id: "5" }) };
const messages = { "MessagingMessages.ts": { default: { getMessage: () => message } } };

test("ViewRaw copies the text and the JSON of the message under the pointer", () => {
    const copied: string[] = [];
    const items = menu(viewRaw, { ...messages, "TextCopyCommands.ts": { writeClipboardText: async (t: string) => void copied.push(t) } }, onMessage);
    assert.deepEqual(items.map((i: any) => i.label), ["Copy raw text", "Copy message JSON"]);
    items.forEach((i: any) => i.run());
    assert.deepEqual(copied, ["**hi**", JSON.stringify({ id: "5" }, null, 2)]);
});

test("menus stay untouched away from a message", () => {
    assert.deepEqual(menu(viewRaw, messages, target({})), []);
});

test("JumpToTop asks for the channel's first messages", () => {
    let asked: unknown;
    const items = menu(jumpToTop, { "MessageCommands.tsx": { jumpToMessage: (a: unknown) => (asked = a) } }, onMessage);
    items[0].run();
    assert.deepEqual(asked, { channelId: "9", messageId: "9" });
});

function fakeDocument() {
    const attached: any[] = [];
    const listeners = new Map<string, Function>();
    const make = () => {
        const node: any = { textContent: "", children: [], append: (...c: any[]) => node.children.push(...c), remove: () => attached.splice(attached.indexOf(node), 1), addEventListener() {}, showModal() {}, close() {} };
        return node;
    };
    const doc = {
        createElement: make,
        documentElement: { append: (n: unknown) => attached.push(n) },
        body: { append: (n: unknown) => attached.push(n) },
        addEventListener: (type: string, f: Function) => void listeners.set(type, f),
        removeEventListener: (type: string) => void listeners.delete(type),
        querySelectorAll: () => [],
    } as unknown as Document;
    return { doc, attached, listeners };
}

test("HideAttachments hides and restores one message's attachments", t => {
    const { doc, attached } = fakeDocument();
    const make = (get: () => Solder) => hideAttachments(get, () => doc);
    const { plugin } = build(make, { "react.production.js": REACT, "MenuItem.tsx": { MenuItem: "item" }, "MenuGroup.tsx": { MenuGroup: "group" }, ...messages });
    plugin.start!();
    t.after(() => plugin.stop!());
    let render: any;
    const open = hook(plugin, "openFromEvent").wrap((_e: unknown, r: unknown) => (render = r));
    const click = () => {
        open({ target: onMessage }, () => null);
        const item = render({ onClose() {} }).props.children[1].props.children.flat()[0];
        item.props.onClick();
        return item.props.children[0];
    };
    assert.equal(click(), "Hide attachments");
    assert.match(attached[0].textContent, /data-message-id="5".*display:none/);
    assert.equal(click(), "Show attachments");
    assert.equal(attached[0].textContent, "");
});

test("ServerInfo shows what is known about the server", () => {
    const { doc, attached } = fakeDocument();
    const guild = { id: "77", name: "Den", ownerId: "1", memberCount: 3, roles: { a: 1, b: 2 } };
    const items = menu(
        get => serverInfo(get, () => doc),
        {
            "Guilds.ts": { default: { getGuild: () => guild } },
            "Users.ts": { default: { getUser: () => ({ username: "boss" }) } },
            "SnowflakeUtils.ts": { extractTimestamp: () => Date.UTC(2021, 5, 15) },
        },
        target({ "[data-guild-id]": { "data-guild-id": "77" } }),
    );
    assert.equal(items[0].label, "Server info");
    items[0].run();
    const text = JSON.stringify(attached[0]);
    for (const part of ["Den", "boss", "77", "2021", '"3"', '"2"']) assert.ok(text.includes(part), part);
});

function press(listeners: Map<string, Function>, type: string, event: Record<string, unknown>) {
    let prevented = false;
    listeners.get(type)!({ preventDefault: () => (prevented = true), stopPropagation() {}, ...event });
    return prevented;
}

test("MessageClickActions deletes your own message on Backspace-click only", t => {
    const { doc, listeners } = fakeDocument();
    const removed: string[] = [];
    let author = "me";
    const make = (get: () => Solder) => messageClickActions(get, () => doc);
    const { plugin } = build(make, {
        "MessagingMessages.ts": { default: { getMessage: () => ({ author: { id: author } }) } },
        "Users.ts": { default: { getCurrentUser: () => ({ id: "me" }) } },
        "MessageCommands.tsx": { remove: (_: string, id: string) => void removed.push(id) },
    });
    plugin.start!();
    t.after(() => plugin.stop!());
    const click = () => press(listeners, "click", { target: onMessage });
    click();
    press(listeners, "keydown", { key: "Backspace" });
    assert.equal(click(), true);
    author = "them";
    click();
    author = "me";
    press(listeners, "keyup", { key: "Backspace" });
    click();
    assert.deepEqual(removed, ["5"]);
});

test("NoMiddleClickPaste swallows only the paste right after a middle click", t => {
    const { doc, listeners } = fakeDocument();
    const { plugin } = build(() => noMiddleClickPaste(() => doc));
    t.mock.timers.enable({ apis: ["Date"] });
    plugin.start!();
    t.after(() => plugin.stop!());
    t.mock.timers.tick(10_000);
    press(listeners, "mouseup", { button: 1 });
    assert.equal(press(listeners, "paste", {}), true);
    t.mock.timers.tick(1000);
    assert.equal(press(listeners, "paste", {}), false);
});

test("RevealAllSpoilers opens the rest of the message on Ctrl-click", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { doc, listeners } = fakeDocument();
    let opened = 0;
    const scope = { querySelectorAll: () => [{ click: () => opened++ }, { click: () => opened++ }] };
    const spoiler = { closest: (s: string) => (s.includes("spoiler-renderer") ? {} : scope) };
    const { plugin } = build(() => revealAllSpoilers(() => doc));
    plugin.start!();
    press(listeners, "click", { target: spoiler, ctrlKey: false });
    t.mock.timers.tick(1);
    assert.equal(opened, 0);
    press(listeners, "click", { target: spoiler, ctrlKey: true });
    t.mock.timers.tick(1);
    assert.equal(opened, 2);
});

test("style plugins add CSS, follow their options and clean up", () => {
    const { doc, attached } = fakeDocument();
    const { plugin } = build(() => noTypingAnimation(() => doc));
    plugin.start!();
    assert.match(attached[0].textContent, /typing\.dot/);
    plugin.stop!();
    assert.equal(attached.length, 0);
    const set = { amount: 12 };
    const blur = build(get => blurMedia(get, () => doc), {}, set).plugin;
    blur.start!();
    assert.match(attached[0].textContent, /blur\(12px\)/);
    set.amount = 3;
    blur.optionsChanged!();
    assert.match(attached[0].textContent, /blur\(3px\)/);
    assert.equal(attached.length, 1);
});

test("ColoredNames gives each author a steady colour", () => {
    const { doc, attached } = fakeDocument();
    const make = (get: () => Solder) => coloredNames(get, () => doc);
    const { plugin } = build(make, { "react.production.js": REACT });
    plugin.start!();
    const Name = hook(plugin, "MessageUsername").wrap("Name");
    Name({ user: { id: "123" } });
    const first = attached[0].textContent;
    Name({ user: { id: "123" } });
    Name({ user: { id: 'bad"]' } });
    assert.match(first, /data-user-id="123"\]\{color:hsl\(\d+,/);
    assert.equal(attached[0].textContent, first);
});

test("FriendsOnline counts friends who are not offline", t => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { doc, attached } = fakeDocument();
    const status: Record<string, string> = { a: "online", b: "offline", c: "idle", d: "online" };
    const make = (get: () => Solder) => friendsOnline(get, () => doc);
    const { plugin } = build(make, {
        "Relationships.ts": { default: { getRelationships: () => [{ id: "a", type: 1 }, { id: "b", type: 1 }, { id: "c", type: 1 }, { id: "d", type: 2 }] } },
        "Presence.ts": { default: { getStatus: (id: string) => status[id] } },
    });
    plugin.start!();
    t.after(() => plugin.stop!());
    t.mock.timers.tick(5000);
    assert.match(attached[0].textContent, /content:"2 on"/);
});

test("KeywordAlert speaks up for other people's matching messages", () => {
    const shown: string[] = [];
    const make = (get: () => Solder) => keywordAlert(get, text => void shown.push(text));
    const { plugin } = build(make, { "Users.ts": { default: { getCurrentUser: () => ({ id: "me" }) } } }, { keywords: "pizza, Raid" });
    let passed = 0;
    const handle = hook(plugin, "handleMessageCreate").wrap(() => passed++);
    handle({ content: "RAID tonight", author: { id: "x", username: "walt" } });
    handle({ content: "pizza", author: { id: "me", username: "me" } });
    handle({ content: "nothing", author: { id: "x", username: "walt" } });
    assert.equal(passed, 3);
    assert.deepEqual(shown, ["walt: RAID tonight"]);
});

test("VoiceNarrator announces who joins and leaves your channel", t => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const said: string[] = [];
    let states: Record<string, { user_id: string }> = { 1: { user_id: "a" } };
    const media = { channelId: "c", guildId: "g", getAllVoiceStatesInChannel: () => states };
    const make = (get: () => Solder) => voiceNarrator(get, text => void said.push(text));
    const { plugin } = build(make, {
        "MediaEngineFacade.ts": { default: media },
        "Users.ts": { default: { getUser: (id: string) => ({ username: id }), getCurrentUser: () => ({ id: "me" }) } },
    });
    plugin.start!();
    t.after(() => plugin.stop!());
    t.mock.timers.tick(1000);
    states = { 2: { user_id: "b" } };
    t.mock.timers.tick(1000);
    media.channelId = "other";
    states = { 3: { user_id: "z" } };
    t.mock.timers.tick(1000);
    assert.deepEqual(said, ["b joined", "a left"]);
});

test("MuteNewServers mutes a server you just joined, not ones you already had", t => {
    t.mock.timers.enable({ apis: ["setInterval", "Date"] });
    t.mock.timers.tick(1_000_000);
    const muted: unknown[] = [];
    let guilds = [{ id: "1" }];
    const joined: Record<string, number> = { "1": 1_000_000, "2": 1_000_000, "3": 0 };
    const make = (get: () => Solder) => muteNewServers(get);
    const { plugin } = build(make, {
        "Guilds.ts": { default: { getGuilds: () => guilds } },
        "GuildMembers.ts": { default: { getMember: (id: string) => ({ joinedAt: new Date(joined[id]) }) } },
        "Users.ts": { default: { getCurrentUser: () => ({ id: "me" }) } },
        "UserGuildSettingsCommands.ts": { updateGuildSettings: (id: string, u: unknown) => void muted.push([id, u]) },
    });
    plugin.start!();
    t.after(() => plugin.stop!());
    t.mock.timers.tick(2000);
    guilds = [{ id: "1" }, { id: "2" }, { id: "3" }];
    t.mock.timers.tick(2000);
    t.mock.timers.tick(2000);
    assert.deepEqual(muted, [["2", { suppress_everyone: true, suppress_roles: true, muted: false }]]);
});
