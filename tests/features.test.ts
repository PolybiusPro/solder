import assert from "node:assert/strict";
import { test } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import type { Plugin } from "../src/core/types.ts";
import { callTimer, formatDuration } from "../src/plugins/callTimer.ts";
import { messageLogger } from "../src/plugins/messageLogger.ts";
import { relationshipNotifier } from "../src/plugins/relationshipNotifier.ts";
import { showUsernames } from "../src/plugins/showUsernames.ts";
import { silentTyping } from "../src/plugins/silentTyping.ts";

const React = { createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children }), Fragment: "fragment" };

/** find() resolves "file name.export" from the table. */
function fakeSolder(table: Record<string, unknown>) {
    const find = (path: string, name?: string) => (path.includes("react.production") ? React : table[`${path.split("/").pop()}.${name}`]);
    return () => ({ find }) as unknown as Solder;
}

function fakeDocument() {
    const styles: { textContent: string; removed: boolean }[] = [];
    const doc = {
        createElement: () => ({ textContent: "", removed: false, remove() { this.removed = true; } }),
        documentElement: { append: (style: any) => void styles.push(style) },
    } as unknown as Document;
    return { getDocument: () => doc, styles };
}

const wrap = (plugin: Plugin, exportName: string, original: any) => plugin.overrides!.find(o => o.exportName === exportName)!.wrap(original);

test("SilentTyping makes postTyping return before it sends", async () => {
    const source = "async postTyping(e){sent.push(e)}";
    const { applied, source: patched } = patchSource(source, silentTyping().patches!);
    assert.equal(applied.length, 1);
    const sent: string[] = [];
    const object = new Function("sent", `return { ${patched} }`)(sent);
    await object.postTyping("channel");
    assert.deepEqual(sent, []);
});

function logged(mine = false) {
    const messages: Record<string, any> = { "11": { content: 'first "draft"\nline two', isCurrentUserAuthor: () => mine } };
    class ChannelMessages {
        static get() {
            return list;
        }
        get(id: string) {
            return messages[id];
        }
        remove(id: string) {
            delete messages[id];
            return this;
        }
    }
    const list = new ChannelMessages();
    const { getDocument, styles } = fakeDocument();
    const plugin = messageLogger(fakeSolder({ "ChannelMessages.ts.ChannelMessages": ChannelMessages }), getDocument);
    wrap(plugin, "ChannelMessages", ChannelMessages);
    // Stand-ins for Fluxer's gateway handlers.
    const onDelete = wrap(plugin, "handleMessageDelete", (data: { id: string }) => void list.remove(data.id));
    const onUpdate = wrap(plugin, "handleMessageUpdate", (data: { id: string; content: string }) => {
        messages[data.id] = { ...messages[data.id], content: data.content };
    });
    plugin.start!();
    return { messages, list, plugin, styles, onDelete, onUpdate };
}

test("MessageLogger keeps someone else's deleted message and marks it", () => {
    const { messages, styles, onDelete } = logged();
    onDelete({ id: "11", channel_id: "1" });
    assert.ok(messages["11"]);
    assert.match(styles[0].textContent, /\[data-message-id="11"\]\{background/);
});

test("MessageLogger lets your own deletes and local removals through", () => {
    const own = logged(true);
    own.onDelete({ id: "11", channel_id: "1" });
    assert.equal(own.messages["11"], undefined);
    const local = logged();
    local.list.remove("11");
    assert.equal(local.messages["11"], undefined);
});

test("MessageLogger shows the text an edit replaced, safely quoted", () => {
    const { messages, styles, onUpdate } = logged();
    onUpdate({ id: "11", channel_id: "1", content: "second" });
    assert.equal(messages["11"].content, "second");
    assert.ok(styles[0].textContent.includes('content:"before: first \\"draft\\"\\a line two"'));
});

test("MessageLogger stops interfering once turned off", () => {
    const { messages, plugin, styles, onDelete } = logged();
    plugin.stop!();
    onDelete({ id: "11", channel_id: "1" });
    assert.equal(messages["11"], undefined);
    assert.equal(styles[0].removed, true);
});

function notifier(type = 1) {
    const shown: string[] = [];
    const getSolder = fakeSolder({
        "Relationships.ts.default": { getRelationship: () => ({ type, user: { username: "kit", globalName: "Kit" } }) },
    });
    const plugin = relationshipNotifier(getSolder, text => void shown.push(text));
    plugin.start!();
    const removed: unknown[] = [];
    const onRemove = wrap(plugin, "handleRelationshipRemove", (data: unknown) => void removed.push(data));
    return { plugin, shown, onRemove, removed };
}

test("RelationshipNotifier reports a friend removing you, and still handles the event", () => {
    const { shown, onRemove, removed } = notifier();
    onRemove({ id: "7" });
    assert.deepEqual(shown, ["Kit (@kit) removed you from their friends."]);
    assert.equal(removed.length, 1);
});

test("RelationshipNotifier stays quiet for your own removal, a block, and cancelled requests", () => {
    const own = notifier();
    wrap(own.plugin, "removeRelationship", () => {})("7");
    own.onRemove({ id: "7" });
    wrap(own.plugin, "blockUser", () => {})("8");
    own.onRemove({ id: "8" });
    assert.deepEqual(own.shown, []);
    const request = notifier(3);
    request.onRemove({ id: "7" });
    assert.deepEqual(request.shown, []);
});

const usernameProps = (previewName?: string) => ({ user: { username: "kit" }, message: { channelId: "1" }, guild: { id: "2" }, previewName });

function rendered(nickname: string, truncate = false) {
    const getSolder = fakeSolder({
        "NicknameUtils.ts.getNickname": () => nickname,
        "NicknameUtils.ts.formatNameForStreamerMode": (name: string) => (truncate ? `${name[0]}.` : name),
    });
    return (props: any) => wrap(showUsernames(getSolder), "MessageUsername", "Original")(props);
}

test("ShowUsernames adds the username beside a different nickname", () => {
    const element = rendered("Captain")(usernameProps());
    assert.equal(element.type, "Original");
    assert.equal(element.props.previewName, "Captain (@kit)");
});

test("ShowUsernames leaves a matching name alone and respects streamer mode", () => {
    assert.equal(rendered("kit")(usernameProps()).props.previewName, undefined);
    assert.equal(rendered("C.", true)(usernameProps()).props.previewName, "C. (@k.)");
});

test("call durations read as minutes and seconds, then hours", () => {
    assert.equal(formatDuration(0), "0:00");
    assert.equal(formatDuration(65_400), "1:05");
    assert.equal(formatDuration(3_723_000), "1:02:03");
});

test("CallTimer keeps the voice panel and adds a timer under it", () => {
    const plugin = callTimer(fakeSolder({}));
    const element = wrap(plugin, "VoiceConnectionStatusInner", "Panel")({ a: 1 });
    assert.equal(element.type, "fragment");
    assert.equal(element.children[0].type, "Panel");
    assert.deepEqual(element.children[0].props, { a: 1 });
    assert.equal(typeof element.children[1].type, "function");
});
