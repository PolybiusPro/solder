// SPDX-License-Identifier: GPL-3.0-or-later
// Plugins that change what you send.

import type { Plugin } from "../core/types.ts";
import { type Get, MODULES, outgoing } from "./common.ts";

const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;
const SUPPRESS_NOTIFICATIONS = 1 << 12;

/** Applies a change to everything except inline code and code blocks. */
function outsideCode(content: string, change: (text: string) => string): string {
    return content
        .split(CODE)
        .map((part, index) => (index % 2 ? part : change(part)))
        .join("");
}

export function textReplace(getSolder: Get): Plugin {
    const rules = () =>
        String(getSolder().option("TextReplace", "rules"))
            .split("\n")
            .map(line => line.split("=>").map(side => side.trim()))
            .filter(sides => sides.length === 2 && sides[0]);
    return {
        name: "TextReplace",
        description: "Swaps words or phrases in what you send.",
        options: {
            rules: { type: "text", label: "Rules, one per line: find => replace", default: "", multiline: true },
        },
        overrides: outgoing(getSolder, "TextReplace", content =>
            outsideCode(content, text => rules().reduce((out, [from, to]) => out.split(from).join(to), text)),
        ),
    };
}

function trimIndent(block: string): string {
    return block.replace(/^(```[^\n]*\n)([\s\S]*?)(\n?```)$/, (_, open: string, body: string, close: string) => {
        const indents = body.split("\n").filter(line => line.trim()).map(line => line.match(/^[ \t]*/)![0].length);
        const shared = indents.length ? Math.min(...indents) : 0;
        return open + body.split("\n").map(line => line.slice(shared)).join("\n") + close;
    });
}

export function unindent(getSolder: Get): Plugin {
    return {
        name: "Unindent",
        description: "Trims the leading indent from code blocks you send.",
        overrides: outgoing(getSolder, "Unindent", content =>
            content
                .split(CODE)
                .map((part, index) => (index % 2 ? trimIndent(part) : part))
                .join(""),
        ),
    };
}

const stamp = (ms: number, style: string) => `<t:${Math.floor(ms / 1000)}:${style}>`;

export function sendTimestamps(getSolder: Get): Plugin {
    return {
        name: "SendTimestamps",
        description: "{time:18:30} sends a clock time and {in:1h30m} a countdown, shown in each reader's time zone.",
        overrides: outgoing(getSolder, "SendTimestamps", content =>
            outsideCode(content, text =>
                text
                    .replace(/\{time:([01]?\d|2[0-3]):([0-5]\d)\}/g, (_, hours: string, minutes: string) => {
                        const date = new Date(Date.now());
                        date.setHours(Number(hours), Number(minutes), 0, 0);
                        return stamp(date.getTime(), "t");
                    })
                    .replace(/\{in:(?=\d)(?:(\d+)h)?(?:(\d+)m)?\}/g, (_, hours = "0", minutes = "0") =>
                        stamp(Date.now() + (Number(hours) * 60 + Number(minutes)) * 60_000, "R"),
                    ),
            ),
        ),
    };
}

export function silentSend(getSolder: Get): Plugin {
    const quiet = (flags = 0) => (getSolder().isEnabled("SilentSend") ? flags | SUPPRESS_NOTIFICATIONS : flags);
    return {
        name: "SilentSend",
        description: "Sends every message silently, so it notifies nobody.",
        overrides: ["send", "createOptimistic"].map(exportName => ({
            module: MODULES.messageCommands,
            exportName,
            wrap: original => (channel: string, message: any) =>
                original(channel, { ...message, flags: quiet(message.flags) }),
        })),
    };
}

export function noReplyPing(getSolder: Get): Plugin {
    return {
        name: "NoReplyPing",
        description: "Starts replies with the ping off. The reply bar can still turn it on.",
        overrides: [
            {
                module: MODULES.messageCommands,
                exportName: "startReply",
                wrap: original => (channel: string, message: string, ping: boolean) =>
                    original(channel, message, getSolder().isEnabled("NoReplyPing") ? false : ping),
            },
        ],
    };
}

function anonymous(file: File): File {
    const spoiler = file.name.startsWith("SPOILER_") ? "SPOILER_" : "";
    const extension = file.name.slice(spoiler.length).match(/\.[A-Za-z0-9]+$/)?.[0] ?? "";
    const random = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => (byte % 36).toString(36)).join("");
    return new File([file], spoiler + random + extension, { type: file.type, lastModified: file.lastModified });
}

export function anonymiseFileNames(getSolder: Get): Plugin {
    return {
        name: "AnonymiseFileNames",
        description: "Replaces the names of files you upload with random ones.",
        overrides: [
            {
                module: "fluxer_app/src/features/messaging/upload/CloudUpload.ts",
                exportName: "CloudUpload",
                wrap(upload) {
                    for (const method of ["addFiles", "createAndStartUploads"]) {
                        const real = upload[method];
                        upload[method] = function (this: unknown, channel: string, files: File[]) {
                            const on = getSolder().isEnabled("AnonymiseFileNames");
                            return real.call(this, channel, on ? files.map(anonymous) : files);
                        };
                    }
                    return upload;
                },
            },
        ],
    };
}
