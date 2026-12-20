import assert from "node:assert/strict";
import { test } from "node:test";
import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import type { UpdateState } from "../src/desktop/updater.ts";
import { solderedTitle } from "../src/plugins/solderedTitle.ts";
import { settingsPage } from "../src/plugins/settingsPage.ts";
import type { Updates } from "../src/plugins/updater.ts";

const state: unknown[] = [];
let cursor = 0;
const React = {
    createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children }),
    useState(initial: unknown) {
        const at = cursor++;
        if (!(at in state)) state[at] = initial;
        const set = (next: any) => void (state[at] = typeof next === "function" ? next(state[at]) : next);
        return [state[at], set];
    },
    useEffect: (run: () => void) => run(),
    useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
};

function fakeSolder() {
    state.length = 0;
    const toggled: [string, boolean][] = [];
    const saved: unknown[] = [];
    const solder = {
        plugins: [
            { name: "Settings", description: "page", required: true },
            { name: "Demo", description: "badge" },
            { name: "Tuned", description: "knobs", options: { on: { type: "boolean", label: "Knob", default: false } } },
        ],
        errors: ["something broke"],
        unmatched: () => ["Demo: gone.ts"],
        reloadNeeded: () => ["Demo"],
        isEnabled: (name: string) => name === "Settings",
        setEnabled: (name: string, on: boolean) => void toggled.push([name, on]),
        option: () => false,
        setOption: (...args: unknown[]) => void saved.push(args),
        find: () => React,
    } as unknown as Solder;
    return { solder, toggled, saved };
}

function fakeUpdates() {
    const did: string[] = [];
    const current = { version: "1.1.0", clone: false, patcher: false } as UpdateState;
    const updates: Updates = {
        current: () => current,
        changed() {},
        watch: () => () => {},
        load: async () => void did.push("load"),
        async check() {
            did.push("check");
            current.ready = "1.2.0";
        },
        act: async () => void did.push("act"),
    };
    return { updates, did };
}

function override(exportName: string, original: any, updates = fakeUpdates().updates) {
    const { solder, toggled, saved } = fakeSolder();
    const found = settingsPage(() => solder, updates).overrides!.find(o => o.exportName === exportName)!;
    return { wrapped: found.wrap(original), toggled, saved };
}

/** The whole tree, with the page's own components rendered. */
function all(node: any): any[] {
    if (Array.isArray(node)) return node.flatMap(all);
    if (!node || typeof node !== "object") return [node];
    if (typeof node.type === "function") return all(node.type(node.props));
    return [node, ...all(node.children)];
}

test("appends one Solder tab and keeps the originals", () => {
    const tabs = [{ type: "themes" }];
    const { wrapped } = override("getSettingsTabs", () => tabs);
    wrapped({});
    const result = wrapped({});
    assert.deepEqual(result.map((tab: any) => tab.type), ["themes", "solder"]);
    assert.equal(result[1].category, "app_settings");
    assert.equal(result[1].label, "Solder");
    assert.equal(typeof result[1].icon, "function");
    assert.equal(tabs.length, 1);
});

test("returns the Solder tab component only for the solder type", () => {
    const { wrapped } = override("getSettingsTabComponent", (type: string) => `original ${type}`);
    assert.equal(wrapped("themes"), "original themes");
    assert.equal(typeof wrapped("solder"), "function");
    assert.equal(wrapped("solder"), wrapped("solder"));
});

function draw(Tab: () => unknown) {
    cursor = 0;
    return all(Tab());
}

test("the tab shows plugin cards with switches, problems and the reload notice", () => {
    const { wrapped, toggled } = override("getSettingsTabComponent", () => null);
    const nodes = draw(wrapped("solder"));
    const switches = nodes.filter(node => node?.props?.role === "switch");
    assert.deepEqual(switches.map(s => [s.props["aria-label"], s.props["aria-checked"]]), [["Demo", false], ["Tuned", false]]);
    switches[0].props.onClick();
    assert.deepEqual(toggled, [["Demo", true]]);
    for (const text of ["Demo", "badge", "Reload to apply: Demo", "something broke", "No match: Demo: gone.ts"]) {
        assert.ok(nodes.includes(text), text);
    }
    assert.ok(!nodes.includes("This page."));
});

test("the version line checks for an update, then offers it", async () => {
    const { updates, did } = fakeUpdates();
    const { wrapped } = override("getSettingsTabComponent", () => null, updates);
    const Tab = wrapped("solder");
    const button = (text: string) => draw(Tab).find(n => n?.type === "button" && n.children.includes(text));
    assert.ok(draw(Tab).includes("Solder 1.1.0"));
    assert.ok(did.includes("load"), "also with the plugin off");
    const checking = button("Check for Updates").props.onClick();
    assert.ok(draw(Tab).includes("Solder 1.1.0. Checking..."));
    await checking;
    button("Restart to update").props.onClick();
    assert.deepEqual(did.filter(what => what !== "load"), ["check", "act"]);
});

test("search and filter narrow the cards", () => {
    const { wrapped } = override("getSettingsTabComponent", () => null);
    const Tab = wrapped("solder");
    const named = (nodes: any[]) => nodes.filter(n => n?.props?.role === "switch").map(n => n.props["aria-label"]);
    draw(Tab).find(n => n?.props?.type === "search").props.onChange({ target: { value: "knob" } });
    assert.deepEqual(named(draw(Tab)), ["Tuned"]);
    draw(Tab).find(n => n?.props?.["aria-label"] === "Filter").props.onChange({ target: { value: "enabled" } });
    assert.deepEqual(named(draw(Tab)), []);
});

test("the cog opens a config window whose fields save", () => {
    const { wrapped, saved } = override("getSettingsTabComponent", () => null);
    const Tab = wrapped("solder");
    assert.equal(draw(Tab).filter(n => n?.type === "dialog").length, 0);
    draw(Tab).find(n => n?.props?.["aria-label"] === "Configure Tuned").props.onClick();
    const nodes = draw(Tab);
    assert.equal(nodes.filter(n => n?.type === "dialog").length, 1);
    nodes.find(n => n?.props?.["aria-label"] === "Knob").props.onClick();
    assert.deepEqual(saved, [["Tuned", "on", true]]);
});

test("the SolderedTitle patch marks the title bar", () => {
    const source = '({"data-flx":"app.native-titlebar.left",children:1})';
    const patched = patchSource(source, solderedTitle().patches!).source;
    assert.equal((0, eval)(patched)["data-solder"], "on");
});

test("SolderedTitle adds its style on start and removes it on stop", () => {
    const attached: any[] = [];
    const doc = {
        createElement: () => ({ textContent: "", remove: () => attached.pop() }),
        documentElement: { append: (node: unknown) => attached.push(node) },
    } as unknown as Document;
    const plugin = solderedTitle(() => doc);
    plugin.start!();
    assert.match(attached[0].textContent, /soldered/);
    plugin.stop!();
    assert.equal(attached.length, 0);
});
