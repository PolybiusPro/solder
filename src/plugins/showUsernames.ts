// SPDX-License-Identifier: GPL-3.0-or-later

import type { Solder } from "../core/solder.ts";
import type { Plugin } from "../core/types.ts";

const NICKNAMES = "fluxer_app/src/features/user/utils/NicknameUtils.ts";
const REACT = "npm/react/cjs/react.production.js";

export function showUsernames(getSolder: () => Solder): Plugin {
    return {
        name: "ShowUsernames",
        description: "Shows the username beside a nickname on messages.",
        enabledByDefault: true,
        options: {
            order: {
                type: "select",
                label: "Which comes first",
                default: "nick",
                choices: { nick: "Nickname (@username)", user: "username (Nickname)" },
            },
        },
        overrides: [
            {
                module: "fluxer_app/src/features/channel/components/MessageUsername.tsx",
                exportName: "MessageUsername",
                wrap: original =>
                    function MessageUsername(props: any) {
                        const solder = getSolder();
                        const { user, guild, message, previewName } = props;
                        const nick = previewName || solder.find(NICKNAMES, "getNickname")?.(user, guild?.id, message.channelId);
                        // Shortened like the nickname is while streamer mode is on.
                        const format = solder.find(NICKNAMES, "formatNameForStreamerMode") ?? ((name: string) => name);
                        const name = user.username && format(user.username);
                        const both = name && nick && nick !== name && nick !== user.username;
                        const shown = (nick: string, name: string) =>
                            solder.option?.("ShowUsernames", "order") === "user" ? `${name} (${nick})` : `${nick} (@${name})`;
                        return solder
                            .find(REACT)
                            .createElement(original, both ? { ...props, previewName: shown(nick, name) } : props);
                    },
            },
        ],
    };
}
