// SPDX-License-Identifier: GPL-3.0-or-later

import type { Solder } from "../core/solder.ts";
import type { Plugin } from "../core/types.ts";

const VOICE = "fluxer_app/src/features/voice/engine/MediaEngineFacade.ts";
const REACT = "npm/react/cjs/react.production.js";

export function formatDuration(ms: number, format = "clock"): string {
    const total = Math.floor(ms / 1000);
    const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
    if (format === "words") return `${hours ? `${hours}h ` : ""}${minutes}m ${seconds}s`;
    const two = (n: number) => String(n).padStart(2, "0");
    return hours ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}

export function callTimer(getSolder: () => Solder): Plugin {
    let channel: string | null = null;
    let since = 0;
    let poll: ReturnType<typeof setInterval> | undefined;

    // Tracked here, not in the component, so that it survives the panel being redrawn.
    function track() {
        const current = getSolder().find(VOICE, "default")?.channelId ?? null;
        if (current !== channel) {
            channel = current;
            since = Date.now();
        }
    }

    function Timer() {
        const React = getSolder().find(REACT);
        const [, setTick] = React.useState(0);
        React.useEffect(() => {
            const id = setInterval(() => setTick((tick: number) => tick + 1), 1000);
            return () => clearInterval(id);
        }, []);
        if (!channel) return null;
        return React.createElement(
            "div",
            { style: { fontSize: "12px", opacity: 0.7, padding: "0 12px 6px", fontVariantNumeric: "tabular-nums" } },
            `In call ${formatDuration(Date.now() - since, getSolder().option?.("CallTimer", "format"))}`,
        );
    }

    return {
        name: "CallTimer",
        description: "Shows how long you have been in the current call.",
        enabledByDefault: true,
        options: {
            format: { type: "select", label: "Timer style", default: "clock", choices: { clock: "1:05:09", words: "1h 5m 9s" } },
        },
        overrides: [
            {
                module: "fluxer_app/src/features/voice/components/voice_connection_status/VoiceConnectionStatusInner.tsx",
                exportName: "VoiceConnectionStatusInner",
                wrap: original =>
                    function VoiceConnectionStatusInner(props: object) {
                        const React = getSolder().find(REACT);
                        const h = React.createElement;
                        return h(React.Fragment, null, h(original, props), h(Timer));
                    },
            },
        ],
        start() {
            poll = setInterval(track, 1000);
        },
        stop() {
            clearInterval(poll);
            channel = null;
        },
    };
}
