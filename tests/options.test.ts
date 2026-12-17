import assert from "node:assert/strict";
import { test } from "node:test";
import type { Solder } from "../src/core/solder.ts";
import type { Plugin } from "../src/core/types.ts";
import { formatDuration } from "../src/plugins/callTimer.ts";
import { messageLogger } from "../src/plugins/messageLogger.ts";
import { showUsernames } from "../src/plugins/showUsernames.ts";

function solderFor(plugin: () => Plugin, find: (path: string, name?: string) => any, set: Record<string, unknown>) {
    return { find, option: (_: string, key: string) => (key in set ? set[key] : plugin().options![key].default) } as unknown as Solder;
}

const wrap = (plugin: Plugin, name: string, original: any) => plugin.overrides!.find(o => o.exportName === name)!.wrap(original);

test("call durations can be spelled out", () => {
    assert.equal(formatDuration(3_909_000, "words"), "1h 5m 9s");
    assert.equal(formatDuration(65_000, "words"), "1m 5s");
    assert.equal(formatDuration(65_000, "clock"), "1:05");
});

test("ShowUsernames can put the username first", () => {
    let plugin!: Plugin;
    const React = { createElement: (type: any, props: any) => props };
    const solder = solderFor(() => plugin, (path, name) => (path.includes("react") ? React : name === "getNickname" ? () => "Dude" : undefined), { order: "user" });
    plugin = showUsernames(() => solder);
    const props = wrap(plugin, "MessageUsername", "x")({ user: { username: "lebowski" }, message: {} }) as any;
    assert.equal(props.previewName, "lebowski (Dude)");
});

test("MessageLogger can be told what to keep", () => {
    const set = { deletes: false, edits: false };
    let plugin!: Plugin;
    const message = { content: "a", isCurrentUserAuthor: () => false, author: {} };
    const solder = solderFor(() => plugin, () => ({ get: () => ({ get: () => message }) }), set);
    const style = { textContent: "", remove() {} };
    plugin = messageLogger(() => solder, () => ({ createElement: () => style, documentElement: { append() {} } }) as unknown as Document);
    plugin.start!();
    wrap(plugin, "handleMessageDelete", () => {})({ id: "1", channel_id: "2" });
    wrap(plugin, "handleMessageUpdate", () => {})({ id: "1", channel_id: "2", content: "b" });
    assert.equal(style.textContent, "");
    set.deletes = true;
    message.author = { bot: true };
    (set as any).ignoreBots = true;
    wrap(plugin, "handleMessageDelete", () => {})({ id: "1", channel_id: "2" });
    assert.equal(style.textContent, "");
});
