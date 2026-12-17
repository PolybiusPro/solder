// SPDX-License-Identifier: GPL-3.0-or-later
// Plugins that react to things happening.

import type { Plugin } from "../core/types.ts";
import { announce, type Get, MODULES, store } from "./common.ts";

export function keywordAlert(getSolder: Get, show = (text: string) => announce(getSolder, text)): Plugin {
    return {
        name: "KeywordAlert",
        description: "Alerts you when a new message contains one of your words.",
        options: { keywords: { type: "text", label: "Words, separated by commas", default: "" } },
        overrides: [
            {
                module: "fluxer_app/src/features/messaging/events/MessageCreate.ts",
                exportName: "handleMessageCreate",
                wrap: original =>
                    function (this: unknown, data: any, ...rest: unknown[]) {
                        const solder = getSolder();
                        const me = store(getSolder, MODULES.users)?.getCurrentUser();
                        if (solder.isEnabled("KeywordAlert") && data.content && data.author?.id !== me?.id) {
                            const text = data.content.toLowerCase();
                            const words = String(solder.option("KeywordAlert", "keywords")).split(",");
                            if (words.some(word => word.trim() && text.includes(word.trim().toLowerCase()))) {
                                show(`${data.author.username}: ${data.content.slice(0, 200)}`);
                            }
                        }
                        return original.call(this, data, ...rest);
                    },
            },
        ],
    };
}

function speak(text: string) {
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

export function voiceNarrator(getSolder: Get, say: (text: string) => void = speak): Plugin {
    let poll: ReturnType<typeof setInterval> | undefined;
    let channel: string | null = null;
    let present = new Set<string>();

    function tick() {
        const media = store(getSolder, "fluxer_app/src/features/voice/engine/MediaEngineFacade.ts");
        const current: string | null = media?.channelId ?? null;
        const states = current ? Object.values<any>(media.getAllVoiceStatesInChannel(media.guildId, current) ?? {}) : [];
        const users = store(getSolder, MODULES.users);
        const me = users?.getCurrentUser()?.id;
        const next = new Set<string>(states.map(state => state.user_id).filter(id => id !== me));
        // Only changes in the channel you stayed in: moving is not news about others.
        if (current && current === channel) {
            const name = (id: string) => users?.getUser(id)?.globalName || users?.getUser(id)?.username || "Someone";
            for (const id of next) if (!present.has(id)) say(`${name(id)} joined`);
            for (const id of present) if (!next.has(id)) say(`${name(id)} left`);
        }
        channel = current;
        present = next;
    }

    return {
        name: "VoiceNarrator",
        description: "Reads out who joins and leaves your voice channel. On Linux this needs speech-dispatcher.",
        start() {
            poll = setInterval(tick, 1000);
        },
        stop() {
            clearInterval(poll);
            channel = null;
        },
    };
}

export function muteNewServers(getSolder: Get): Plugin {
    let poll: ReturnType<typeof setInterval> | undefined;
    let known: Set<string> | undefined;

    function tick() {
        const guilds: { id: string }[] | undefined = store(getSolder, MODULES.guilds)?.getGuilds();
        const me = store(getSolder, MODULES.users)?.getCurrentUser();
        if (!guilds?.length || !me) return;
        for (const { id } of guilds) {
            if (!known || known.has(id)) continue;
            // The join date tells a new server from one that only just loaded.
            const joined = store(getSolder, MODULES.members)?.getMember(id, me.id)?.joinedAt;
            if (!joined || Date.now() - joined.getTime() > 120_000) continue;
            const solder = getSolder();
            void solder.find("fluxer_app/src/features/user/commands/UserGuildSettingsCommands.ts", "updateGuildSettings")?.(id, {
                suppress_everyone: solder.option("MuteNewServers", "everyone"),
                suppress_roles: solder.option("MuteNewServers", "roles"),
                muted: solder.option("MuteNewServers", "muted"),
            });
        }
        known = new Set(guilds.map(guild => guild.id));
    }

    return {
        name: "MuteNewServers",
        description: "Quietens a server as soon as you join it.",
        options: {
            everyone: { type: "boolean", label: "Ignore @everyone and @here", default: true },
            roles: { type: "boolean", label: "Ignore role mentions", default: true },
            muted: { type: "boolean", label: "Mute the whole server", default: false },
        },
        start() {
            poll = setInterval(tick, 2000);
        },
        stop() {
            clearInterval(poll);
            known = undefined;
        },
    };
}
