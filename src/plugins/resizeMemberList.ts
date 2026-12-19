// SPDX-License-Identifier: GPL-3.0-or-later
// A drag handle on the member list, modelled on the one Fluxer gives the channel list.

import type { Plugin } from "../core/types.ts";
import { type Doc, type Get, page } from "./common.ts";

const NAME = "ResizeMemberList";
const ID = "solder-member-list-handle";
const LIST = '[data-flx$="member-list-container.member-list-container"]';
const FRAME = '[data-flx="app.outline-frame.bounds"]';
const WIDTH = "--layout-member-list-width";
const MIN = 160;
const MAX = 480;
const DEFAULT = 264;

/** Widths are in pixels at the default text size, so that the list scales with it. */
export function memberListCss(width: number): string {
    return [
        // Leaves the chat 16rem, counting the second server column BetterFolders can open.
        `:root{${WIDTH}:clamp(${MIN / 16}rem,${width / 16}rem,100vw - 2 * var(--layout-guild-list-width) - var(--layout-sidebar-width) - 16rem)!important}`,
        `${FRAME}:has(>#${ID}){position:relative}`,
        // max-width changes nothing here: it is how the width in effect is read back.
        `#${ID}{position:absolute;inset-block:0;inset-inline-start:0;z-index:21;width:.375rem;max-width:var(${WIDTH});cursor:col-resize;touch-action:none;user-select:none;outline:none;opacity:0;transition:opacity .16s;background:color-mix(in srgb,var(--background-secondary-lighter) 65%,var(--text-primary) 35%)}`,
        `#${ID}:is(:hover,:focus-visible,:active){opacity:.92}`,
    ].join("\n");
}

export function resizeMemberList(getSolder: Get, getDocument: Doc = page): Plugin {
    let style: HTMLStyleElement | undefined;
    let cleanup = () => {};

    const saved = (): number => getSolder().option(NAME, "width");
    const save = (width: number) => getSolder().setOption(NAME, "width", Math.round(width));
    const show = (width: number) => {
        if (style) style.textContent = memberListCss(width);
    };

    function createHandle(doc: Document): HTMLElement {
        const handle = doc.createElement("div");
        handle.id = ID;
        handle.tabIndex = 0;
        handle.setAttribute("role", "separator");
        handle.setAttribute("aria-orientation", "vertical");
        handle.setAttribute("aria-label", "Resize member list");

        const view = doc.defaultView!;
        const scale = () => (parseFloat(view.getComputedStyle(doc.documentElement).fontSize) || 16) / 16;
        const current = () => parseFloat(view.getComputedStyle(handle).maxWidth) / scale() || saved();
        const towardsChat = () => (doc.documentElement.dir === "rtl" ? 1 : -1);
        const fit = (width: number) => Math.min(MAX, Math.max(MIN, width));

        let drag: { pointer: number; x: number; from: number; width?: number } | undefined;
        handle.addEventListener("pointerdown", event => {
            if (event.button !== 0) return;
            event.preventDefault();
            handle.setPointerCapture(event.pointerId);
            drag = { pointer: event.pointerId, x: event.clientX, from: current() };
        });
        handle.addEventListener("pointermove", event => {
            if (drag?.pointer !== event.pointerId) return;
            drag.width = fit(drag.from + ((event.clientX - drag.x) * towardsChat()) / scale());
            show(drag.width);
        });
        // Also follows a release or a cancelled drag.
        handle.addEventListener("lostpointercapture", () => {
            const width = drag?.width;
            drag = undefined;
            if (width !== undefined) save(width);
        });
        handle.addEventListener("dblclick", () => save(DEFAULT));
        handle.addEventListener("keydown", event => {
            const step = (event.shiftKey ? 48 : 12) * towardsChat();
            if (event.key === "ArrowLeft") save(fit(current() - step));
            else if (event.key === "ArrowRight") save(fit(current() + step));
            else if (event.key === "Enter") save(DEFAULT);
            else return;
            event.preventDefault();
            event.stopPropagation();
        });
        return handle;
    }

    return {
        name: NAME,
        description: "Drag the edge of the member list to resize it. Double-click the edge to reset.",
        enabledByDefault: true,
        options: {
            width: { type: "number", label: "Width in pixels", default: DEFAULT, min: MIN, max: MAX },
        },
        start() {
            const doc = getDocument();
            style = doc.createElement("style");
            show(saved());
            doc.documentElement.append(style);

            const handle = createHandle(doc);
            // Fluxer draws the list anew when it is toggled or the channel changes.
            const attach = () => {
                const frame = doc.querySelector(LIST)?.closest(FRAME);
                if (frame && handle.parentNode !== frame) frame.append(handle);
            };
            const observer = new (doc.defaultView as any).MutationObserver(attach);
            observer.observe(doc.documentElement, { childList: true, subtree: true });
            attach();
            cleanup = () => {
                observer.disconnect();
                handle.remove();
            };
        },
        stop() {
            cleanup();
            style?.remove();
            style = undefined;
        },
        optionsChanged() {
            show(saved());
        },
    };
}
