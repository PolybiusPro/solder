// SPDX-License-Identifier: GPL-3.0-or-later
// Fluxer has no game activity, so the game stands in for your custom status. It goes out
// with your presence only: your saved status is never changed.

import type { Plugin } from "../core/types.ts";
import { type Get, store } from "./common.ts";
import { BUTTON_PATCH, type Classes, gameActivityButton } from "./gameActivityButton.ts";

const PRESENCE = "fluxer_app/src/features/presence/state/LocalPresence.ts";
const SETTINGS_UPDATE = "fluxer_app/src/features/user/events/UserSettingsUpdate.ts";
const CHECK_MS = 15_000;
// The server keeps a status while any of your devices is online, so one left by a crash must run out.
const LEASE_MS = 15 * 60_000;
// Sent again this often while the game runs, as others may lose a status that you still see.
const RENEW_MS = 60_000;
const NAME = "GameActivity";

interface Page {
    scope: {
        SolderGame?: () => object | null;
        SolderGameButton?: (classes: Classes) => unknown;
        SolderSettingsSaved?: () => void;
    };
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
    const watchers = new Set<() => void>();
    const changed = () => watchers.forEach(watcher => watcher());

    const option = (key: string) => String(getSolder().option(NAME, key));

    function show(next: string | null, renew = false) {
        if (next === text && (next === null || (!renew && expires - page!.now() > LEASE_MS - RENEW_MS))) return;
        text = next;
        expires = page!.now() + LEASE_MS;
        store(getSolder, PRESENCE)?.updatePresence();
    }

    const status = () =>
        text === null
            ? null
            : { text, expiresAt: new Date(expires).toISOString(), emojiId: null, emojiName: "\u{1F3AE}", emojiAnimated: null };

    const wanted = () => getSolder().option(NAME, "show") === true;

    async function check() {
        const games = wanted() ? await page!.ask(option("rules")).catch(() => undefined) : [];
        if (!poll) return;
        // A failed check does not mean that the game closed. If they keep failing, the status runs out.
        if (!games && wanted()) return;
        const ignored = option("ignore").split(",").map(name => name.trim().toLowerCase());
        const game = wanted() ? games?.find(name => !ignored.includes(name.toLowerCase())) : undefined;
        show(game === undefined ? null : option("text").replaceAll("{game}", () => game));
    }

    const leave = () => show(null);
    // Saved settings put your own status back for everyone else, but Fluxer sees no change to send.
    // A new lease is a change, so the game goes out again.
    const settingsSaved = () => show(text, true);

    const button = gameActivityButton(getSolder, {
        state: () => (getSolder().isEnabled(NAME) && getSolder().option(NAME, "button") === true ? (wanted() ? "on" : "off") : "gone"),
        watch(watcher) {
            watchers.add(watcher);
            return () => void watchers.delete(watcher);
        },
        toggle: () => getSolder().setOption(NAME, "show", !wanted()),
    });

    return {
        name: NAME,
        description:
            "Shows the game you are playing as your custom status, with a button beside mute and deafen to hide it. Yours comes back when you stop.",
        options: {
            show: { type: "boolean", label: "Show what you are playing", default: true },
            button: { type: "boolean", label: "Show a button for it beside mute and deafen", default: true },
            text: { type: "text", label: "Status, where {game} is the name", default: "Playing {game}" },
            ignore: { type: "text", label: "Games to leave out, separated by commas", default: "Wallpaper Engine" },
            rules: {
                type: "text",
                label: "Games it misses, one per line: program => name",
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
            {
                module: SETTINGS_UPDATE,
                find: /[\w$]+\.default\.updateUserSettings\([\w$]+\)/,
                replace: "$&,window.SolderSettingsSaved?.()",
            },
            BUTTON_PATCH,
        ],
        check,
        start() {
            page = given ?? real();
            page.scope.SolderGame = status;
            page.scope.SolderGameButton = button;
            page.scope.SolderSettingsSaved = settingsSaved;
            poll = setInterval(() => void check(), CHECK_MS);
            if (typeof window !== "undefined") window.addEventListener("pagehide", leave);
            void check();
            changed();
        },
        stop() {
            clearInterval(poll);
            poll = undefined;
            if (typeof window !== "undefined") window.removeEventListener("pagehide", leave);
            show(null);
            delete page?.scope.SolderGame;
            delete page?.scope.SolderGameButton;
            delete page?.scope.SolderSettingsSaved;
            changed();
        },
        optionsChanged() {
            void check();
            changed();
        },
    };
}
