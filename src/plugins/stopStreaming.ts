// SPDX-License-Identifier: GPL-3.0-or-later

import type { Plugin } from "../core/types.ts";
import { type Get, MODULES, store } from "./common.ts";

const ENGINE = "fluxer_app/src/features/voice/engine/MediaEngineFacade.ts";
const LABEL = "Stop streaming";
// The monitor of Phosphor's MonitorPlay, which Fluxer's share button has, with a stop sign in place of the triangle.
const MONITOR =
    "M168,224a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,224ZM232,64V176a24,24,0,0,1-24,24H48a24,24,0,0,1-24-24V64A24,24,0,0,1,48,40H208A24,24,0,0,1,232,64Z";
const STOP = "M108,92h40a8,8,0,0,1,8,8v40a8,8,0,0,1-8,8H108a8,8,0,0,1-8-8V100A8,8,0,0,1,108,92Z";

/** Fluxer's own class names for the disconnect button. */
interface Classes {
    button: string;
    icon: string;
}

interface Scope {
    SolderStopStreaming?: (classes: Classes) => unknown;
}

export function stopStreaming(getSolder: Get, scope: () => Scope = () => window as Scope): Plugin {
    async function stop() {
        try {
            await store(getSolder, ENGINE).setScreenShareEnabled(false);
        } catch (error) {
            console.warn("[Solder] StopStreaming:", error);
            getSolder().find(MODULES.toasts, "createToast")?.({
                type: "error",
                children: "The stream did not stop properly. You may still be streaming, so check or leave the call.",
                timeout: 10_000,
            });
        }
    }

    // Not a component: called while Fluxer draws the panel, which then follows what is read here.
    function draw({ button, icon }: Classes) {
        const people: any[] = Object.values(store(getSolder, ENGINE)?.participants ?? {});
        if (!people.some(person => person.isLocal && person.isScreenShareEnabled)) return null;
        const h = getSolder().find(MODULES.react).createElement;
        const Tooltip = getSolder().find(MODULES.tooltip, "Tooltip");
        const control = h(
            "button",
            { type: "button", className: button, "aria-label": LABEL, title: Tooltip ? undefined : LABEL, onClick: stop },
            h(
                "svg",
                { viewBox: "0 0 256 256", width: "1em", height: "1em", className: icon, fill: "currentColor", "aria-hidden": true },
                h("path", { d: MONITOR + STOP, fillRule: "evenodd" }),
            ),
        );
        return Tooltip ? h(Tooltip, { text: LABEL }, control) : control;
    }

    return {
        name: "StopStreaming",
        description: "A button beside the one that leaves the call, to stop your stream with one click.",
        enabledByDefault: true,
        patches: [
            {
                module: "fluxer_app/src/features/voice/components/voice_connection_status/VoiceConnectionStatusInner.tsx",
                find: /(className:([\w$]+\.[\w$]+),onClick:\(\)=>\{let [\w$]+=\(\)=>[\w$]+\.default\.disconnectFromVoiceChannel\("user"\)[^]{0,500}?className:([\w$]+\.[\w$]+),"data-flx":"voice\.voice-connection-status\.voice-connection-status-inner\.icon"(?:\}\)){4})\]/,
                replace: "$1,window.SolderStopStreaming?.({button:$2,icon:$3})]",
            },
        ],
        start() {
            scope().SolderStopStreaming = draw;
        },
        stop() {
            delete scope().SolderStopStreaming;
        },
    };
}
