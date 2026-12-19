// SPDX-License-Identifier: GPL-3.0-or-later
// Live check against the installed Fluxer, with a throwaway profile so the
// real login and any running instance are left alone. Run after a build.

import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { launch } from "./devtools/launch.ts";

// A patched copy of the install: `node dist/solder.mjs install <copy>`, never the real one here.
const command = process.env.SOLDER_SMOKE_COMMAND;
if (!command) throw new Error("Set SOLDER_SMOKE_COMMAND to a patched copy of Fluxer.");

const windows = process.platform === "win32";
const profile = mkdtempSync(join(tmpdir(), "solder-smoke-"));
const env = { ...process.env };
// Windows has no variable for the profile folder, but a portable Fluxer keeps it beside itself.
if (windows) env.FLUXER_PORTABLE = "1";
else for (const name of ["CONFIG", "DATA", "CACHE"]) {
    env[`XDG_${name}_HOME`] = join(profile, name.toLowerCase());
    mkdirSync(env[`XDG_${name}_HOME`]!);
}

// Point SOLDER_SMOKE_MODULES at ~/.config/fluxer/modules to test the UI build in daily use.
// That folder holds downloaded app code only.
const modules = process.env.SOLDER_SMOKE_MODULES;
const config = windows ? join(dirname(command), "data") : env.XDG_CONFIG_HOME!;
if (modules) cpSync(modules, join(config, "fluxer", "modules"), { recursive: true });

// Loads Fluxer's lazy settings modules without signing in, then exercises the overrides.
async function probeSettings() {
    const solder = (window as any).Solder;
    const require = solder.require;
    const map = await (await fetch("/module-map.json")).json();
    // The settings code spans many lazy chunks, so fetch them all. Worker chunks reject, harmlessly.
    const chunks = new Set(Object.values<any>(map.modules).flatMap(entry => entry.chunkIds ?? []));
    await Promise.allSettled([...chunks].map(id => require.e(id)));
    const load = (path: string) => require(map.modules[path].id);
    const utils = "fluxer_app/src/features/user/components/settings_utils";
    const out: Record<string, unknown> = {};
    const step = async (name: string, run: () => unknown) => {
        try {
            out[name] = await run();
        } catch (error) {
            out[name] = `threw ${(error as Error).name}: ${(error as Error).message}`;
        }
    };

    await step("loadConstants", () => (load(`${utils}/SettingsConstants.tsx`), "ok"));
    await step("loadTabs", () => (load(`${utils}/DesktopSettingsTabs.ts`), "ok"));
    const dom = "npm/react-dom/cjs/react-dom-client.production.js";

    // Fluxer's own list needs a signed-in instance, so without one this step reports that.
    await step("tabList", () => {
        const getTabs = solder.find(`${utils}/SettingsConstants.tsx`, "getSettingsTabs");
        return getTabs({ _: (d: any) => d.message ?? "" }).map((tab: any) => tab.type).slice(-3);
    });
    await step("tabListIsOverridden", () =>
        String(solder.find(`${utils}/SettingsConstants.tsx`, "getSettingsTabs")).includes('"Solder"'),
    );
    await step("rendered", async () => {
        const Tab = solder.find(`${utils}/DesktopSettingsTabs.ts`, "getSettingsTabComponent")("solder");
        const React = solder.find("npm/react/cjs/react.production.js");
        const container = document.createElement("div");
        document.body.append(container);
        load(dom);
        const root = solder.find(dom).createRoot(container);
        root.render(React.createElement(Tab));
        await new Promise(resolve => setTimeout(resolve, 500));
        const text = container.innerText;
        root.unmount();
        container.remove();
        return text;
    });

    // Run every module a plugin hooks, so that a hook which no longer fits shows up as unmatched.
    await step("hooked", () => {
        const paths = solder.plugins.flatMap((p: any) => [...(p.overrides ?? []), ...(p.patches ?? [])]);
        for (const { module } of paths) {
            const entry = map.modules[module];
            require(entry.id ?? entry.concatenatedInto);
        }
        return paths.length;
    });
    await step("overridden", () => {
        const f = "fluxer_app/src/features";
        const text = (path: string, name: string) => String(solder.find(`${f}/${path}`, name)).slice(0, 60);
        return [
            text("channel/components/MessageUsername.tsx", "MessageUsername"),
            text("voice/components/voice_connection_status/VoiceConnectionStatusInner.tsx", "VoiceConnectionStatusInner"),
            text("relationship/events/RelationshipRemove.ts", "handleRelationshipRemove"),
            text("relationship/commands/RelationshipCommands.ts", "removeRelationship"),
        ];
    });
    // MessageLogger is off by default. Its store is checked when the run turns it on.
    // Drives the real delete handler and message list with a stand-in message.
    await step("deleteKept", () => {
        const f = "fluxer_app/src/features/messaging";
        const List = solder.find(`${f}/state/ChannelMessages.ts`, "ChannelMessages");
        const real = List.get;
        List.get = () => ({ has: () => false, get: () => ({ content: "x", isCurrentUserAuthor: () => false }) });
        let handler = "ok";
        try {
            solder.find(`${f}/events/MessageDelete.ts`, "handleMessageDelete")({ id: "99", channel_id: "1" });
        } catch (error) {
            handler = `threw ${(error as Error).message}`;
        } finally {
            List.get = real;
        }
        const list = new List("1");
        const marked = [...document.querySelectorAll("style")].some(e => e.textContent?.includes('[data-message-id="99"]'));
        return { handler, marked, removeSkipped: list.remove("99") === list };
    });
    await step("folders", () => ({
        row: typeof (window as any).SolderFolderRow,
        createPortal: typeof solder.find("npm/react-dom/cjs/react-dom.production.js")?.createPortal,
        flxInDom: document.querySelectorAll("[data-flx]").length,
    }));
    // Fetches every chunk already happened above, so each hooked module can run here.
    await step("options", () =>
        solder.plugins.filter((p: any) => p.options).map((p: any) => `${p.name}:${Object.keys(p.options).map(k => solder.option(p.name, k) !== undefined).join()}`).length,
    );
    await step("configWindow", async () => {
        const Tab = solder.find(`${utils}/DesktopSettingsTabs.ts`, "getSettingsTabComponent")("solder");
        const React = solder.find("npm/react/cjs/react.production.js");
        const container = document.createElement("div");
        container.style.cssText = "position:fixed;inset:0;overflow:auto;padding:24px;background:var(--background-secondary);color:var(--text-primary);z-index:200000";
        document.body.append(container);
        const root = solder.find(dom).createRoot(container);
        root.render(React.createElement(Tab));
        const wait = () => new Promise(resolve => setTimeout(resolve, 300));
        await wait();
        (window as any).solderShot = { container, root };
        const cards = container.querySelectorAll('[role="switch"]').length;
        container.querySelector<HTMLButtonElement>('[aria-label="Configure BetterFolders"]')!.click();
        await wait();
        const dialog = container.querySelector("dialog");
        return { cards, open: dialog?.open, text: dialog?.innerText };
    });
    await step("narrator", () => speechSynthesis.getVoices().length);
    return out;
}

const fluxer = await launch({ command, env });
const results: Record<string, unknown> = {};
try {
    const [session] = fluxer.pages.values();
    const evaluate = async (expression: string) => {
        const reply = await fluxer.send(
            "Runtime.evaluate",
            { expression, returnByValue: true, awaitPromise: true },
            session,
        );
        if (reply.exceptionDetails) return { threw: reply.exceptionDetails.exception?.description };
        return reply.result.value;
    };
    await delay(15_000);
    results.core = await evaluate(
        "(async () => ({ errors: Solder.errors, unmatched: Solder.unmatched(), url: location.href, version: (await (await fetch('/version.json')).json()).version, badge: (e => e && getComputedStyle(e, '::after').content)(document.querySelector('[data-solder]')), scriptPolicy: (await fetch(location.href)).headers.get('content-security-policy')?.split(';').find(d => d.trim().startsWith('script-src'))?.trim() }))()",
    );
    const shot = await fluxer.send("Page.captureScreenshot", {}, session);
    writeFileSync(join(profile, "shot.png"), Buffer.from(shot.data, "base64"));
    // Turn every plugin on and reload, so that the off-by-default ones are exercised too.
    await evaluate("Solder.plugins.forEach(p => Solder.setEnabled(p.name, true))");
    await fluxer.send("Page.reload", {}, session);
    await delay(8_000);
    results.settings = await evaluate(`(${probeSettings})()`);
    const page = await fluxer.send("Page.captureScreenshot", {}, session);
    writeFileSync(join(profile, "page.png"), Buffer.from(page.data, "base64"));
    results.after = await evaluate("({ errors: Solder.errors, unmatched: Solder.unmatched() })");
} finally {
    console.log(JSON.stringify(results, null, 2));
    console.log("screenshot:", join(profile, "shot.png"), join(profile, "page.png"));
    fluxer.child.kill();
}
