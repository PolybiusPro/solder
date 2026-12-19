// SPDX-License-Identifier: GPL-3.0-or-later
// Lets the role editor send animated icons, to servers that were set up to take them.

import type { Plugin } from "../core/types.ts";
import { type Get, MODULES, store } from "./common.ts";

const FIELD = "fluxer_app/src/features/guild/components/modals/guild_tabs/guild_roles_tab/RoleIconField.tsx";
const POLICY = "fluxer_common/js/fluxer-constants/src/AssetFormatPolicy.ts";
const RUNTIME = "fluxer_app/src/features/app/state/RuntimeConfig.ts";

// The server's limits for a role icon.
const MAX_BYTES = 256 * 1024;
const MIN_SIDE = 32;
const MAX_SIDE = 1024;
// Sizes the media proxy offers. An emoji may be larger than a role icon may be.
const EMOJI_SIZES = [128, 96, 64, 48, 32];

interface Browser {
    scope: any;
    fetch: typeof fetch;
    /** Width and height of an image's first frame. */
    measure(image: Blob): Promise<{ width: number; height: number }>;
}

const real = (): Browser => ({
    scope: window,
    fetch: window.fetch.bind(window),
    async measure(image) {
        const bitmap = await createImageBitmap(image);
        const { width, height } = bitmap;
        bitmap.close();
        return { width, height };
    },
});

async function dataUrl(image: Blob): Promise<string> {
    let binary = "";
    for (const byte of new Uint8Array(await image.arrayBuffer())) binary += String.fromCharCode(byte);
    return `data:${image.type};base64,${btoa(binary)}`;
}

export function animatedRoleIcons(getSolder: Get, given?: Browser): Plugin {
    let page: Browser | undefined;

    // fluxer.app refuses animated role icons, so the editor stays as it is there.
    const on = () => store(getSolder, RUNTIME)?.isSelfHosted() === true;

    async function fits(file: Blob): Promise<boolean> {
        const side = (length: number) => length >= MIN_SIDE && length <= MAX_SIDE;
        const size = file.size <= MAX_BYTES ? await page!.measure(file).catch(() => undefined) : undefined;
        if (size && side(size.width) && side(size.height)) return true;
        getSolder().find(MODULES.toasts, "createToast")?.({
            type: "error",
            children: `An animated role icon can be up to 256 KB, and ${MIN_SIDE} to ${MAX_SIDE} pixels a side.`,
            timeout: 10_000,
        });
        return false;
    }

    /** The emoji with its animation, or undefined to leave it to Fluxer, which makes a still. */
    async function emoji(
        picked: { id: string; animated?: boolean },
        url: (id: string, size: number) => string,
    ): Promise<string | undefined> {
        if (!picked.animated || !on()) return undefined;
        for (const size of EMOJI_SIZES) {
            const response = await page!.fetch(url(picked.id, size));
            if (!response.ok) throw new Error(`emoji request failed with status ${response.status}`);
            const image = await response.blob();
            if (image.size <= MAX_BYTES) return dataUrl(image);
        }
        return undefined;
    }

    return {
        name: "AnimatedRoleIcons",
        description:
            "Role icons can be animated images or animated emoji. Only for self-hosted Fluxer servers changed to accept them.",
        patches: [
            {
                module: POLICY,
                find: /(\brole_icon:\{upload:)([\w$]+)(,mimes:[\w$]+\()\2\)/,
                replace: '$1[...$2,"gif"]$3[...$2,"gif"])',
            },
            {
                // An animated file skips the crop window, which would turn it into a still.
                module: FIELD,
                find: /if\(([\w$]+)\)(return void [\w$]+\([\w$]+\);)(try\{([\w$]+)=await \(0,[\w$]+\.[\w$]+\)\(([\w$]+)\)\}catch\{[^}]*\})(.{0,200}?\.ROLE_ICON,.{0,900}?onSkip:[^?]+\?\(\)=>([\w$]+)\(\4\))/,
                replace:
                    "if($1&&!window.SolderRoleIcons?.on())$2$3if($1){if(await window.SolderRoleIcons.fits($5))$7($4);return}$6",
            },
            {
                module: FIELD,
                find: /=await (async function\(([\w$]+)\)\{let [\w$]+=await fetch\((\(0,[\w$]+\.[\w$]+\))\((\(0,[\w$]+\.[\w$]+\))\(\{id:\2,animated:!1,size:128\}\)\)\).{0,300}?\}\(([\w$]+)\.id\))/,
                replace:
                    "=await window.SolderRoleIcons?.emoji($5,(id,size)=>$3($4({id,animated:!0,size})))??await $1",
            },
        ],
        start() {
            page = given ?? real();
            page.scope.SolderRoleIcons = { on, fits, emoji };
        },
        stop() {
            delete page?.scope.SolderRoleIcons;
        },
    };
}
