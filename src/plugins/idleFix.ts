// SPDX-License-Identifier: GPL-3.0-or-later
// Fluxer's idle timer is sound, but Electron feeds it zeros on KDE Wayland, and on Windows while
// you are busy. After ten minutes of those it only counts activity in its own window, and shows
// you as idle while you play.

import type { Plugin } from "../core/types.ts";
import { type Get, store } from "./common.ts";

const IDLE = "fluxer_app/src/features/ui/state/Idle.ts";
const CHECK_MS = 10_000;
const MINUTE_MS = 60_000;

interface Page {
    scope: { SolderIdle?: { read(): number | undefined; away(): boolean; limit(): number; check(): Promise<void> } };
    now(): number;
    ask(): Promise<{ idle: number | null; away: boolean }>;
}

const real = (): Page => ({
    scope: window as Page["scope"],
    now: Date.now,
    async ask() {
        const response = await fetch("/solder/idle");
        if (!response.ok) throw new Error(`idle time returned ${response.status}`);
        return response.json();
    },
});

export function idleFix(getSolder: Get, given?: Page): Plugin {
    let page: Page | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    /** When the last input was. Undefined leaves Fluxer to its own reading. */
    let last: number | undefined;
    let active = false;
    let away = false;

    const limit = () => getSolder().option("IdleFix", "minutes") * MINUTE_MS;
    const update = () => store(getSolder, IDLE)?.updateIdleState();

    function read() {
        if (last === undefined) return undefined;
        return active ? 1 : page!.now() - last;
    }

    async function check() {
        const state = await page!.ask().catch(() => ({ idle: null, away: false }));
        if (!poll) return;
        last = state.idle === null ? undefined : page!.now() - state.idle;
        active = state.idle === 1;
        away = state.away;
        update();
    }

    return {
        name: "IdleFix",
        description: "Marks you idle by what you do anywhere, not only in Fluxer, and at once when the screen locks. For KDE on Wayland, and Windows.",
        enabledByDefault: true,
        options: {
            minutes: { type: "number", label: "Minutes without activity before you are idle", default: 10, min: 1, max: 1440 },
        },
        patches: [
            {
                module: IDLE,
                find: /await ([\w$]+\.getSystemIdleTimeMs\(\))/,
                replace: "await(window.SolderIdle?.read()??$1)",
            },
            {
                module: IDLE,
                find: /applyInactiveDuration\(([\w$]+)\)\{/,
                replace: "$&if(window.SolderIdle?.away())$1=Infinity;",
            },
            {
                // Only the idle status. The AFK state beside it has a timeout of its own.
                module: IDLE,
                find: /(\.idle=[\w$]+>=)(6e5)/,
                replace: "$1(window.SolderIdle?.limit()??$2)",
            },
        ],
        start() {
            page = given ?? real();
            page.scope.SolderIdle = { read, away: () => away, limit, check };
            poll = setInterval(() => void check(), CHECK_MS);
            void check();
        },
        stop() {
            clearInterval(poll);
            poll = undefined;
            last = undefined;
            away = false;
            delete page?.scope.SolderIdle;
            update();
        },
        optionsChanged: update,
    };
}
