// SPDX-License-Identifier: GPL-3.0-or-later
// Recreates a server's layout: channels, categories, roles and their permissions.
// Messages, members, emoji and the icon are not copied.

import type { Plugin } from "../core/types.ts";
import { announce, type Get, menuItems, MODULES, store } from "./common.ts";

const CHANNELS = "fluxer_app/src/features/channel/state/Channels.ts";
const GUILD_COMMANDS = "fluxer_app/src/features/guild/commands/GuildCommands.ts";
const KEY = "solderServerCopy";
// Fluxer gives this button its own context menu, even with no servers joined.
const ADD_SERVER = '[data-flx="app.sidebar-nav.add-guild-button.button.add-guild"]';

/** Fluxer's own template import format. Ids are renumbered, @everyone is 0. */
export function buildTemplate(guild: any, channels: readonly any[]) {
    const roles = Object.values<any>(guild.roles).sort(
        (a, b) => Number(b.id === guild.id) - Number(a.id === guild.id) || a.position - b.position,
    );
    const roleIds = new Map<string, number>(roles.map((role, i) => [role.id, i]));
    const kept = channels
        .filter(channel => !channel.threadFields)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    // Categories go first so that every parent exists before its children.
    kept.sort((a, b) => Number(b.type === 4) - Number(a.type === 4));
    const channelIds = new Map<string, number>(kept.map((channel, i) => [channel.id, i + 1]));

    return {
        name: guild.name as string,
        description: (guild.description || null) as string | null,
        verification_level: guild.verificationLevel,
        default_message_notifications: guild.defaultMessageNotifications,
        explicit_content_filter: guild.explicitContentFilter,
        system_channel_flags: guild.systemChannelFlags,
        system_channel_id: channelIds.get(guild.systemChannelId) ?? null,
        afk_timeout: guild.afkTimeout,
        roles: roles.map(role => ({
            id: roleIds.get(role.id)!,
            name: role.id === guild.id ? "@everyone" : (role.name as string),
            permissions: String(role.permissions),
            color: role.color,
            hoist: role.hoist,
            mentionable: role.mentionable,
            unicode_emoji: role.unicodeEmoji,
        })),
        channels: kept.map(channel => ({
            id: channelIds.get(channel.id)!,
            type: channel.type as number,
            name: channel.name,
            topic: channel.topic,
            position: channel.position ?? 0,
            parent_id: channelIds.get(channel.parentId) ?? null,
            bitrate: channel.bitrate,
            user_limit: channel.userLimit,
            voice_connection_limit: channel.voiceConnectionLimit,
            nsfw: channel.nsfw,
            rate_limit_per_user: channel.rateLimitPerUser,
            // Type 0 is a role. Member overwrites name people who are not there.
            permission_overwrites: Object.values<any>(channel.permissionOverwrites)
                .filter(o => o.type === 0 && roleIds.has(o.id))
                .map(o => ({ id: roleIds.get(o.id)!, type: 0, allow: String(o.allow), deny: String(o.deny) })),
        })),
    };
}

export function serverCopy(getSolder: Get): Plugin {
    // Kept in storage too, so it survives switching accounts.
    const storage = () => (typeof window === "undefined" ? undefined : window.localStorage);
    let copied: ReturnType<typeof buildTemplate> | undefined;

    function load() {
        if (copied) return copied;
        try {
            const saved = storage()?.getItem(KEY);
            return saved ? (JSON.parse(saved) as ReturnType<typeof buildTemplate>) : undefined;
        } catch {
            return undefined;
        }
    }

    function copy(guild: any) {
        copied = buildTemplate(guild, store(getSolder, CHANNELS)?.getGuildChannels(guild.id) ?? []);
        try {
            storage()?.setItem(KEY, JSON.stringify(copied));
        } catch {
            // The copy held in memory still works until Fluxer reloads.
        }
        announce(getSolder, `Copied ${copied.channels.length} channels and ${copied.roles.length} roles from ${copied.name}`);
    }

    async function create(template: ReturnType<typeof buildTemplate>) {
        try {
            const createFromTemplate = getSolder().find(GUILD_COMMANDS, "createFromTemplate");
            if (!createFromTemplate) throw new Error("Fluxer's server creation is not loaded yet");
            await createFromTemplate({ name: template.name, template });
            announce(getSolder, `Created ${template.name}`);
        } catch (error) {
            announce(getSolder, `Could not create ${template.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    return {
        name: "ServerCopy",
        description: "Right-click a server to copy its channels and roles, then create it again on another account.",
        enabledByDefault: true,
        overrides: [
            menuItems(getSolder, "ServerCopy", target => {
                const template = load();
                const createHere = template ? [{ label: `Create "${template.name}" copy here`, run: () => void create(template) }] : [];
                if (target.closest(ADD_SERVER)) return createHere;
                const node = target.closest("[data-guild-id]");
                if (!node || node.hasAttribute("data-user-id")) return [];
                const guild = store(getSolder, MODULES.guilds)?.getGuild(node.getAttribute("data-guild-id"));
                if (!guild) return [];
                return [{ label: "Copy server layout", run: () => copy(guild) }, ...createHere];
            }),
        ],
    };
}
