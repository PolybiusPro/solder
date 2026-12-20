// SPDX-License-Identifier: GPL-3.0-or-later
// Offers the update that Fluxer's main process has downloaded (see src/desktop/updater.ts).

import type { Plugin } from "../core/types.ts";
import type { PatcherResult, UpdateState } from "../desktop/updater.ts";
import { type Get, MODULES } from "./common.ts";

const NAME = "Updater";
const CHECK_MS = 6 * 60 * 60_000;
const COMMAND = "curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash";
const DOWNLOAD =
    "M12 3a1 1 0 0 1 1 1v8.59l2.3-2.3a1 1 0 0 1 1.4 1.42l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.42l2.3 2.3V4a1 1 0 0 1 1-1ZM6 18h12a1 1 0 1 1 0 2H6a1 1 0 1 1 0-2Z";

interface Page {
    state(): Promise<UpdateState>;
    check(): Promise<UpdateState>;
    patcher(): Promise<PatcherResult>;
    copy(text: string): Promise<void>;
}

async function ask(path: string, method: string) {
    const response = await fetch(`/solder/update${path}`, { method });
    if (!response.ok) throw new Error(`the updater returned ${response.status}`);
    return response.json();
}

const real: Page = {
    state: () => ask("", "GET"),
    check: () => ask("/check", "POST"),
    patcher: async () => (await ask("/patcher", "POST")).result,
    copy: text => navigator.clipboard.writeText(text),
};

export type Updates = ReturnType<typeof createUpdates>;

/** What the button and the settings page share. */
export function createUpdates(getSolder: Get, page = real) {
    const watchers = new Set<() => void>();
    let current: UpdateState | undefined;
    let acting: Promise<void> | undefined;

    const changed = () => watchers.forEach(watcher => watcher());
    const toast = (children: string) => getSolder().find(MODULES.toasts, "createToast")?.({ type: "info", children, timeout: 20_000 });

    async function take(answer: Promise<UpdateState>) {
        try {
            current = await answer;
        } catch (error) {
            // Not from GitHub, whose failures are part of an answer. What is known stands.
            if (current) current = { ...current, error: error instanceof Error ? error.message : String(error) };
        }
        changed();
    }

    function restart() {
        getSolder().find(MODULES.persistence, "flushPendingPersistWrites")?.();
        const relaunch = getSolder().find(MODULES.windowBehavior, "relaunchDesktopApp");
        if (relaunch) return relaunch();
        toast("Quit Fluxer and open it again to update Solder.");
    }

    async function run() {
        if (!current) return;
        if (current.patcher) {
            const result = await page.patcher().catch((): PatcherResult => "unavailable");
            if (result === "dismissed") return;
            if (result === "unavailable") {
                const copied = await page.copy(COMMAND).then(() => true, () => false);
                return void toast(
                    copied
                        ? "To update Solder: Quit Fluxer, then run the copied command in a terminal."
                        : `To update Solder: Quit Fluxer, then run this in a terminal: ${COMMAND}`,
                );
            }
            await take(page.state());
        }
        if (current.ready) await restart();
    }

    return {
        /** Undefined until the first answer. */
        current: () => current,
        changed,
        watch(watcher: () => void) {
            watchers.add(watcher);
            return () => void watchers.delete(watcher);
        },
        load: () => take(page.state()),
        check: () => take(page.check()),
        /** What the button does. */
        act: () => (acting ??= run().finally(() => (acting = undefined))),
    };
}

/** The version line in Settings. "checked" is after a check made there. */
export function describeUpdate(state: UpdateState | undefined, phase: "idle" | "checking" | "checked"): { text: string; button?: string } {
    if (!state) return { text: "Solder" };
    const name = `Solder ${state.version}`;
    if (state.clone) return { text: `${name}, built from source. It does not update itself.` };
    if (phase === "checking") return { text: `${name}. Checking...` };
    if (state.ready) return { text: `${name}. Version ${state.ready} is ready.`, button: "Restart to update" };
    if (state.patcher) return { text: `${name}. One step is left, which needs your password.`, button: "Finish updating" };
    const button = "Check for Updates";
    if (state.error) return { text: `${name}. Could not check for updates: ${state.error}`, button };
    return { text: phase === "checked" ? `${name}. Up to date.` : name, button };
}

/** Fluxer's own class names for its update button. */
interface Classes {
    button: string;
    icon: string;
}

interface Scope {
    SolderUpdater?: (classes: Classes) => unknown;
}

export function updater(getSolder: Get, updates: Updates, scope: () => Scope = () => window as Scope): Plugin {
    let poll: ReturnType<typeof setInterval> | undefined;

    function label(): string | null {
        const state = updates.current();
        if (!getSolder().isEnabled(NAME) || !state) return null;
        if (state.ready) return "Restart to update Solder";
        return state.patcher ? "Finish updating Solder" : null;
    }

    function Button({ button, icon }: Classes) {
        const React = getSolder().find(MODULES.react);
        const h = React.createElement;
        const text = React.useSyncExternalStore(updates.watch, label);
        if (!text) return null;
        const Tooltip = getSolder().find(MODULES.tooltip, "Tooltip");
        const control = h(
            "button",
            { type: "button", className: button, "aria-label": text, title: Tooltip ? undefined : text, onClick: updates.act },
            h("svg", { viewBox: "0 0 24 24", className: icon, fill: "currentColor", "aria-hidden": true }, h("path", { d: DOWNLOAD })),
        );
        return Tooltip ? h(Tooltip, { text, position: "bottom" }, control) : control;
    }

    return {
        name: NAME,
        description: "Downloads new versions of Solder and offers a restart when one is ready.",
        enabledByDefault: true,
        patches: [
            {
                module: "fluxer_app/src/features/channel/components/ChannelHeader.tsx",
                // The classes are taken from Fluxer's own update button, which comes before.
                find: /(?<=className:([\w$]+\.[\w$]+),onClick:[\w$]+,disabled:"updating"===[^]*?className:"updating"===[\w$]+\?[\w$]+\.[\w$]+:([\w$]+\.[\w$]+)(?![\w$])[^]*)(![\w$]+&&)(\(0,[\w$]+\.jsx\)\([\w$]+,\{"data-flx":"channel\.channel-header\.updater-icon"\}\))/,
                replace: "$3$4,$3window.SolderUpdater?.({button:$1,icon:$2})",
            },
        ],
        start() {
            scope().SolderUpdater = classes => getSolder().find(MODULES.react).createElement(Button, classes);
            poll = setInterval(() => void updates.check(), CHECK_MS);
            void updates.check();
        },
        stop() {
            clearInterval(poll);
            delete scope().SolderUpdater;
            updates.changed();
        },
    };
}
