// SPDX-License-Identifier: GPL-3.0-or-later
// Plugins that change what clicks and keys do.

import type { Plugin } from "../core/types.ts";
import { type Doc, type Get, listeners, messageAt, MODULES, page, store } from "./common.ts";

const SPOILER = '[data-flx$="spoiler-renderer.button.click"]';

export function revealAllSpoilers(getDocument: Doc = page): Plugin {
    return {
        name: "RevealAllSpoilers",
        description: "Ctrl-click a spoiler to open every spoiler in that message, Ctrl+Shift for all on screen.",
        ...listeners(getDocument, {
            click(event) {
                if (!(event.ctrlKey || event.metaKey) || !event.target.closest?.(SPOILER)) return;
                const scope = event.shiftKey ? getDocument() : event.target.closest("[data-message-id]");
                // After Fluxer has handled this click.
                setTimeout(() => {
                    for (const other of scope?.querySelectorAll(`${SPOILER}[data-revealed="false"]`) ?? []) {
                        (other as HTMLElement).click();
                    }
                });
            },
        }),
    };
}

export function messageClickActions(getSolder: Get, getDocument: Doc = page): Plugin {
    let held = false;
    return {
        name: "MessageClickActions",
        description: "Hold Backspace and click your own message to delete it. It does not ask first.",
        ...listeners(getDocument, {
            keydown(event) {
                if (event.key === "Backspace") held = true;
            },
            keyup(event) {
                if (event.key === "Backspace") held = false;
            },
            // A keyup that happens while the window is away is never seen.
            focus() {
                held = false;
            },
            click(event) {
                const at = held ? messageAt(event.target) : undefined;
                if (!at) return;
                const message = store(getSolder, MODULES.messages)?.getMessage(at.channelId, at.messageId);
                const me = store(getSolder, MODULES.users)?.getCurrentUser();
                if (!message || message.author.id !== me?.id) return;
                event.preventDefault();
                event.stopPropagation();
                void getSolder().find(MODULES.messageCommands, "remove")?.(at.channelId, at.messageId);
            },
        }),
    };
}

export function noMiddleClickPaste(getDocument: Doc = page): Plugin {
    let clicked = -Infinity;
    const note = (event: { button: number }) => {
        if (event.button === 1) clicked = Date.now();
    };
    return {
        name: "NoMiddleClickPaste",
        description: "Stops a middle click from pasting, as Linux otherwise does.",
        ...listeners(getDocument, {
            mousedown: note,
            mouseup: note,
            paste(event) {
                if (Date.now() - clicked > 500) return;
                event.preventDefault();
                event.stopPropagation();
            },
        }),
    };
}
