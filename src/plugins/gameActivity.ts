// SPDX-License-Identifier: GPL-3.0-or-later
// Fluxer has no game activity, so the game stands in for your custom status. It goes out
// with your presence only: your saved status is never changed.

import type { Plugin } from "../core/types.ts";
import { type Get, store } from "./common.ts";

const PRESENCE = "fluxer_app/src/features/presence/state/LocalPresence.ts";
const CHECK_MS = 15_000;
// The server keeps a status while any of your devices is online, so one left by a crash must run out.
const LEASE_MS = 15 * 60_000;
const RENEW_MS = 5 * 60_000;

interface Page {
    scope: { SolderGame?: () => object | null };
    now(): number;
    /** Names of the running games, the latest started first. */
    ask(rules: string): Promise<string[]>;
}

const real = (): Page => ({
    scope: window as Page["scope"],
    now: Date.now,
    async ask(rules) {
        const response = await fetch(`/solder/games?rules=${encodeURIComponent(rules)}`);
        if (!response.ok) throw new Error(`game list returned ${response.status}`);
        return (await response.json()).map((game: { name: string }) => game.name);
    },
});

export function gameActivity(getSolder: Get, given?: Page): Plugin & { check(): Promise<void> } {
    let page: Page | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let text: string | null = null;
    let expires = 0;

    const option = (key: string) => String(getSolder().option("GameActivity", key));

    function show(next: string | null) {
        if (next === text && (next === null || expires - page!.now() > RENEW_MS)) return;
        text = next;
        expires = page!.now() + LEASE_MS;
        store(getSolder, PRESENCE)?.updatePresence();
    }

    const status = () =>
        text === null
            ? null
            : { text, expiresAt: new Date(expires).toISOString(), emojiId: null, emojiName: "\u{1F3AE}", emojiAnimated: null };

    async function check() {
        // No answer means no game: better than claiming one that may have closed.
        const games = await page!.ask(option("rules")).catch(() => []);
        if (!poll) return;
        const ignored = option("ignore").split(",").map(name => name.trim().toLowerCase());
        const game = games.find(name => !ignored.includes(name.toLowerCase()));
        show(game === undefined ? null : option("text").replaceAll("{game}", () => game));
    }

    const leave = () => show(null);

    return {
        name: "GameActivity",
        description: "Shows the game you are playing as your custom status. Yours comes back when you stop.",
        options: {
            text: { type: "text", label: "Status, where {game} is the name", default: "Playing {game}" },
            ignore: { type: "text", label: "Games to leave out, separated by commas", default: "Wallpaper Engine" },
            rules: {
                type: "text",
                label: "Games outside Steam, one per line: program => name",
                default: "",
                multiline: true,
                placeholder: "quake.exe => Quake",
            },
        },
        patches: [
            {
                module: PRESENCE,
                find: /(\(0,[\w$]+\.[\w$]+\)\()([\w$]+\.getCustomStatus\(\)\);this\.customStatus=)/,
                replace: "$1window.SolderGame?.()??$2",
            },
        ],
        check,
        start() {
            page = given ?? real();
            page.scope.SolderGame = status;
            poll = setInterval(() => void check(), CHECK_MS);
            if (typeof window !== "undefined") window.addEventListener("pagehide", leave);
            void check();
        },
        stop() {
            clearInterval(poll);
            poll = undefined;
            if (typeof window !== "undefined") window.removeEventListener("pagehide", leave);
            show(null);
            delete page?.scope.SolderGame;
        },
        optionsChanged: () => void check(),
    };
}
