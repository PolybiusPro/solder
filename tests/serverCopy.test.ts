// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { test } from "node:test";

import { buildTemplate, serverCopy } from "../src/plugins/serverCopy.ts";

const guild = {
    id: "900",
    name: "Home",
    description: "",
    systemChannelId: "12",
    afkTimeout: 300,
    verificationLevel: 1,
    defaultMessageNotifications: 1,
    explicitContentFilter: 0,
    systemChannelFlags: 0,
    roles: {
        "901": { id: "901", name: "Mods", position: 2, permissions: 8n, color: 5, hoist: true, mentionable: false, unicodeEmoji: null },
        "900": { id: "900", name: "everyone", position: 0, permissions: 1024n, color: 0, hoist: false, mentionable: false, unicodeEmoji: null },
    },
};

const channel = (id: string, type: number, extra: object = {}) => ({
    id,
    type,
    name: `c${id}`,
    topic: null,
    position: 0,
    parentId: null,
    bitrate: null,
    userLimit: null,
    voiceConnectionLimit: null,
    nsfw: false,
    rateLimitPerUser: 0,
    permissionOverwrites: {},
    threadFields: null,
    ...extra,
});

test("roles are renumbered with @everyone first as 0", () => {
    const { roles } = buildTemplate(guild, []);
    assert.deepEqual(
        roles.map(r => [r.id, r.name, r.permissions]),
        [
            [0, "@everyone", "1024"],
            [1, "Mods", "8"],
        ],
    );
});

test("channels keep their category and role overwrites under new ids", () => {
    const template = buildTemplate(guild, [
        channel("12", 0, {
            parentId: "11",
            topic: "hi",
            permissionOverwrites: {
                "900": { id: "900", type: 0, allow: 0n, deny: 1024n },
                "901": { id: "901", type: 0, allow: 1024n, deny: 0n },
                "555": { id: "555", type: 1, allow: 1024n, deny: 0n },
            },
        }),
        channel("11", 4),
    ]);
    const [category, text] = template.channels;
    assert.equal(category.type, 4);
    assert.equal(text.parent_id, category.id);
    assert.equal(text.topic, "hi");
    assert.deepEqual(text.permission_overwrites, [
        { id: 0, type: 0, allow: "0", deny: "1024" },
        { id: 1, type: 0, allow: "1024", deny: "0" },
    ]);
    assert.equal(template.system_channel_id, text.id);
});

test("threads are left out and nothing carries an original id", () => {
    const template = buildTemplate(guild, [channel("12", 0), channel("13", 11, { parentId: "12", threadFields: {} })]);
    assert.equal(template.channels.length, 1);
    assert.doesNotMatch(JSON.stringify(template), /"(900|901|12|13)"/);
});

test("the add server button offers the copy, for accounts with no servers yet", () => {
    const saved = JSON.stringify(buildTemplate(guild, []));
    (globalThis as any).window = { localStorage: { getItem: () => saved } };
    try {
        const solder = { isEnabled: () => true, find: () => ({ createElement: (...args: unknown[]) => args }) };
        const [override] = serverCopy(() => solder as any).overrides!;
        let rendered: unknown;
        const open = override.wrap((_event: unknown, render: unknown) => (rendered = render)) as Function;
        const original = () => null;
        const button = '[data-flx="app.sidebar-nav.add-guild-button.button.add-guild"]';

        open({ target: { closest: (selector: string) => (selector === button ? {} : null) } }, original);
        assert.notEqual(rendered, original);

        open({ target: { closest: () => null } }, original);
        assert.equal(rendered, original);
    } finally {
        delete (globalThis as any).window;
    }
});
