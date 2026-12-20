// SPDX-License-Identifier: GPL-3.0-or-later
// After GameActivityToggle in Vencord, which the icon is from,
// Copyright (c) 2023 Vendicated and contributors.

import type { Plugin } from "../core/types.ts";
import { type Get, MODULES } from "./common.ts";
import { isSharing, setSharing, watchSharing } from "./gameActivity.ts";

const NAME = "GameActivityToggle";
const TOOLTIP = "fluxer_app/src/features/ui/tooltip/Tooltip.tsx";
const CONTROLLER =
    "M3.06 20.4q-1.53 0-2.37-1.065T.06 16.74l1.26-9q.27-1.8 1.605-2.97T6.06 3.6h11.88q1.8 0 3.135 1.17t1.605 2.97l1.26 9q.21 1.53-.63 2.595T20.94 20.4q-.63 0-1.17-.225T18.78 19.5l-2.7-2.7H7.92l-2.7 2.7q-.45.45-.99.675t-1.17.225Zm14.94-7.2q.51 0 .855-.345T19.2 12q0-.51-.345-.855T18 10.8q-.51 0-.855.345T16.8 12q0 .51.345 .855T18 13.2Zm-2.4-3.6q.51 0 .855-.345T16.8 8.4q0-.51-.345-.855T15.6 7.2q-.51 0-.855.345T14.4 8.4q0 .51.345 .855T15.6 9.6ZM6.9 13.2h1.8v-2.1h2.1v-1.8h-2.1v-2.1h-1.8v2.1h-2.1v1.8h2.1v2.1Z";
const SLASH = "M22.7 2.7a1 1 0 0 0-1.4-1.4l-20 20a1 1 0 1 0 1.4 1.4Z";
const GAP = "M23.27 4.73 19.27 .73 -.27 20.27 3.73 24.27Z";

/** Fluxer's own class names for the buttons beside this one. */
interface Classes {
    button: string;
    active: string;
    icon: string;
}

interface Scope {
    SolderGameToggle?: (classes: Classes) => unknown;
}

export function gameActivityToggle(getSolder: Get, scope: () => Scope = () => window as Scope): Plugin {
    const watchers = new Set<() => void>();
    const changed = () => watchers.forEach(watcher => watcher());
    const state = () => (getSolder().isEnabled(NAME) ? (isSharing(getSolder) ? "on" : "off") : "gone");

    function watch(watcher: () => void) {
        const unwatch = watchSharing(watcher);
        watchers.add(watcher);
        return () => {
            unwatch();
            watchers.delete(watcher);
        };
    }

    function toggle() {
        setSharing(getSolder, !isSharing(getSolder));
        if (isSharing(getSolder) && getSolder().reloadNeeded().includes("GameActivity")) {
            getSolder().find(MODULES.toasts, "createToast")?.({ type: "info", children: "Reload Fluxer to start GameActivity.", timeout: 10_000 });
        }
    }

    function Toggle({ button, active, icon }: Classes) {
        const React = getSolder().find(MODULES.react);
        const h = React.createElement;
        const now = React.useSyncExternalStore(watch, state);
        if (now === "gone") return null;
        const on = now === "on";
        const text = on ? "Hide game activity" : "Show game activity";
        const Tooltip = getSolder().find(TOOLTIP, "Tooltip");
        const control = h(
            "button",
            {
                type: "button",
                role: "switch",
                "aria-checked": on,
                "aria-label": "Game activity",
                title: Tooltip ? undefined : text,
                className: on ? button : `${button} ${active}`,
                onClick: toggle,
            },
            h(
                "svg",
                { viewBox: "0 0 24 24", className: icon, fill: "currentColor", "aria-hidden": true },
                h("path", { d: CONTROLLER, mask: on ? undefined : "url(#solder-game-gap)" }),
                on ? null : h("path", { d: SLASH }),
                on
                    ? null
                    : h("mask", { id: "solder-game-gap" }, h("rect", { fill: "white", width: 24, height: 24 }), h("path", { fill: "black", d: GAP })),
            ),
        );
        return Tooltip ? h(Tooltip, { text }, control) : control;
    }

    return {
        name: NAME,
        description: "A button beside mute and deafen that shows or hides the game you are playing. Works with GameActivity.",
        patches: [
            {
                module: "fluxer_app/src/features/app/components/layout/UserArea.tsx",
                // The classes are taken from the mute button, which comes next.
                find: /("data-flx":"app\.user-area\.user-area-inner\.controls-container",children:\[)(?=.{0,1500}?className:\(0,[\w$]+\.[\w$]+\)\(([\w$]+\.[\w$]+),[\w$]+&&([\w$]+\.[\w$]+),.{0,900}?weight:"fill",className:([\w$]+\.[\w$]+),)/,
                replace: "$1window.SolderGameToggle?.({button:$2,active:$3,icon:$4}),",
            },
        ],
        start() {
            scope().SolderGameToggle = classes => getSolder().find(MODULES.react).createElement(Toggle, classes);
            changed();
        },
        stop() {
            delete scope().SolderGameToggle;
            changed();
        },
    };
}
