// SPDX-License-Identifier: GPL-3.0-or-later
// Plugins that change how things look.

import type { Plugin } from "../core/types.ts";
import { type Doc, type Get, MODULES, page, store, stylesheet } from "./common.ts";

export function noTypingAnimation(getDocument: Doc = page): Plugin {
    return stylesheet(
        { name: "NoTypingAnimation", description: "Holds the typing dots still." },
        () => '[data-flx^="channel.typing.dot"]{animation:none!important;opacity:1!important}',
        getDocument,
    );
}

export function blurMedia(getSolder: Get, getDocument: Doc = page): Plugin {
    const media = '[data-flx^="channel.embeds"] :is(img,video)';
    return stylesheet(
        {
            name: "BlurMedia",
            description: "Blurs images and video in chat until you point at them.",
            options: { amount: { type: "number", label: "Blur in pixels", default: 20, min: 1, max: 60 } },
        },
        () => `${media}{filter:blur(${getSolder().option("BlurMedia", "amount")}px);transition:filter .15s}${media}:hover{filter:none}`,
        getDocument,
    );
}

function hue(id: string): number {
    let hash = 0;
    for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return hash % 360;
}

export function coloredNames(getSolder: Get, getDocument: Doc = page): Plugin {
    const seen = new Set<string>();
    const css = () => {
        const saturation = getSolder().option("ColoredNames", "saturation");
        const lightness = getSolder().option("ColoredNames", "lightness");
        return [...seen]
            .map(id => `[data-user-id="${id}"]{color:hsl(${hue(id)},${saturation}%,${lightness}%)!important}`)
            .join("\n");
    };
    let active = false;
    const sheet: Plugin = stylesheet(
        {
            name: "ColoredNames",
            description: "Gives every author their own name colour, over role colours.",
            options: {
                saturation: { type: "number", label: "Saturation", default: 70, min: 0, max: 100 },
                lightness: { type: "number", label: "Lightness", default: 68, min: 30, max: 90 },
            },
            overrides: [
                {
                    module: MODULES.username,
                    exportName: "MessageUsername",
                    wrap: original =>
                        function ColoredName(props: any) {
                            const id = String(props.user?.id);
                            if (active && !seen.has(id) && /^\d+$/.test(id)) {
                                seen.add(id);
                                sheet.optionsChanged!();
                            }
                            return getSolder().find(MODULES.react).createElement(original, props);
                        },
                },
            ],
        },
        css,
        getDocument,
    );
    const { start, stop } = sheet;
    sheet.start = () => {
        active = true;
        start!();
    };
    sheet.stop = () => {
        active = false;
        stop!();
    };
    return sheet;
}

export function friendsOnline(getSolder: Get, getDocument: Doc = page): Plugin {
    const BUTTON = '[data-flx="app.sidebar-nav.fluxer-button.fluxer-button.select"]';
    let poll: ReturnType<typeof setInterval> | undefined;
    const css = () => {
        const friends = store(getSolder, "fluxer_app/src/features/relationship/state/Relationships.ts")?.getRelationships();
        const presence = store(getSolder, "fluxer_app/src/features/presence/state/Presence.ts");
        if (!friends || !presence) return "";
        const online = friends.filter(
            (r: { id: string; type: number }) => r.type === 1 && !["offline", "invisible"].includes(presence.getStatus(r.id)),
        ).length;
        return `${BUTTON}{position:relative}${BUTTON}::after{content:"${online} on";position:absolute;bottom:-2px;left:50%;transform:translateX(-50%);font-size:10px;line-height:1.4;padding:0 4px;border-radius:6px;background:var(--background-tertiary);color:var(--text-primary);white-space:nowrap}`;
    };
    const sheet = stylesheet(
        { name: "FriendsOnline", description: "Shows how many friends are online on the home button." },
        css,
        getDocument,
    );
    return {
        ...sheet,
        start() {
            sheet.start!();
            poll = setInterval(() => sheet.optionsChanged!(), 5000);
        },
        stop() {
            clearInterval(poll);
            sheet.stop!();
        },
    };
}
