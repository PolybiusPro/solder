// SPDX-License-Identifier: GPL-3.0-or-later
// Finds new releases of Solder and keeps them ready for when Fluxer quits (see files.ts). Root's
// copy of the patcher on Linux (see service.ts) is the one part that takes a password.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { digest, type Files, stage, swap, waiting, WAITING } from "./files.ts";

const LATEST = "https://api.github.com/repos/PolybiusPro/solder/releases/latest";
const PATCHER = "solder.mjs";
const FILES = ["main.mjs", "preload.cjs", PATCHER];
const PATH = "/solder/update";
/** What pkexec exits with when its window is closed. */
const DISMISSED = 126;

export interface UpdateState {
    /** The version in use. */
    version: string;
    /** Run from a clone, which is updated by building it. */
    clone: boolean;
    /** The version that waits for a restart. */
    ready?: string;
    /** Root's patcher differs from Solder's own. */
    patcher: boolean;
    /** Why the check just made failed. Not kept. */
    error?: string;
}

export type PatcherResult = "done" | "dismissed" | "unavailable";

export interface UpdaterMachine {
    /** The folder Solder's files are in. */
    home: string;
    version: string;
    clone: boolean;
    /** Root's copy of the patcher. Not on Windows. */
    patcher?: string;
    fetch(url: string): Promise<Response>;
    /** Copies as root, after asking for the password. Resolves to pkexec's exit code. */
    copyAsRoot(from: string, to: string): Promise<number>;
}

interface Release {
    tag_name: string;
    assets: { name: string; digest?: string | null; browser_download_url: string }[];
}

type Handler = (request: Request) => Response | Promise<Response>;

function numbers(version: string): number[] | undefined {
    return /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
}

/** Anything that is not a plain x.y.z is never newer. */
export function newer(version: string, than: string): boolean {
    const [a, b] = [numbers(version), numbers(than)];
    if (!a || !b) return false;
    const at = a.findIndex((number, index) => number !== b[index]);
    return at >= 0 && a[at]! > b[at]!;
}

function read(path: string): Buffer | undefined {
    try {
        return readFileSync(path);
    } catch {
        return undefined;
    }
}

/** Lets calls made while one is under way share it. */
function shared<T>(run: () => Promise<T>): () => Promise<T> {
    let current: Promise<T> | undefined;
    return () => (current ??= run().finally(() => (current = undefined)));
}

export function createUpdater(machine: UpdaterMachine, source = LATEST) {
    const { home, version, clone } = machine;

    /** The patcher that root's copy should be the same as. */
    function wanted(): string | undefined {
        const next = waiting(home) === undefined ? [] : [join(home, WAITING, PATCHER)];
        return [...next, join(home, PATCHER)].find(path => read(path));
    }

    /** The two paths, if root's copy is out of date. */
    function stale(): [string, string] | undefined {
        const { patcher } = machine;
        const from = wanted();
        if (clone || !patcher || !from) return;
        const current = read(patcher);
        return current && !current.equals(read(from)!) ? [from, patcher] : undefined;
    }

    function state(): UpdateState {
        const next = clone ? undefined : waiting(home);
        return { version, clone, ...(next && newer(next, version) ? { ready: next } : {}), patcher: stale() !== undefined };
    }

    async function get(url: string): Promise<Response> {
        const response = await machine.fetch(url);
        if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
        return response;
    }

    async function download({ assets }: Release): Promise<Files> {
        const files = FILES.map(async name => {
            const asset = assets.find(asset => asset.name === name);
            if (!asset) throw new Error(`the release has no ${name}`);
            const data = Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer());
            if (asset.digest !== digest(data)) {
                throw new Error(`${name} does not match its checksum`);
            }
            return [name, data.toString()];
        });
        return Object.fromEntries(await Promise.all(files));
    }

    async function look(): Promise<void> {
        const release: Release | null = await (await get(source)).json();
        if (!release?.tag_name || !release.assets) throw new Error("the answer was not a release");
        const found = release.tag_name.replace(/^v/, "");
        if (newer(found, version) && found !== waiting(home)) stage(home, found, await download(release));
    }

    return {
        state,
        /** Never rejects. What went wrong is in the answer. */
        check: shared(async (): Promise<UpdateState> => {
            if (clone) return state();
            try {
                await look();
                return state();
            } catch (error) {
                return { ...state(), error: error instanceof Error ? error.message : String(error) };
            }
        }),
        updatePatcher: shared(async (): Promise<PatcherResult> => {
            const paths = stale();
            if (!paths) return "done";
            const code = await machine.copyAsRoot(...paths).catch(() => undefined);
            return code === 0 ? "done" : code === DISMISSED ? "dismissed" : "unavailable";
        }),
    };
}

/** Resolves to pkexec's exit code. */
export function copyAsRoot(from: string, to: string, pkexec = "pkexec"): Promise<number> {
    return new Promise((done, fail) => {
        // Without a desktop to show its window it would ask in a terminal, which nobody may be looking at.
        const child = execFile(pkexec, ["--disable-internal-agent", "install", "-m", "644", from, to]);
        child.once("error", fail);
        child.once("close", code => done(code ?? 1));
    });
}

interface Quitting {
    on(event: string, listener: () => void): unknown;
}

export function swapOnQuit(home: string, app: Quitting & { hasSingleInstanceLock(): boolean }, process: Quitting): void {
    const finish = () => {
        // Opening Fluxer again starts a second one, which quits at once. The first still uses the files.
        if (!app.hasSingleInstanceLock()) return;
        try {
            swap(home);
        } catch (error) {
            console.error("[Solder] not updated, will try again on the next quit:", error);
        }
    };
    // Fluxer's own restart skips will-quit, and its forced shutdown skips quit as well.
    app.on("quit", finish);
    process.on("exit", finish);
}

/** Answers Solder's own addresses on Fluxer's scheme and leaves the rest to Fluxer. */
export function serveUpdates(handler: Handler, updater: ReturnType<typeof createUpdater>): Handler {
    const actions: Record<string, () => Promise<object>> = {
        [`${PATH}/check`]: updater.check,
        [`${PATH}/patcher`]: async () => ({ result: await updater.updatePatcher() }),
    };
    return async request => {
        const { pathname } = new URL(request.url);
        const headers = { "cache-control": "no-store" };
        if (pathname === PATH) return Response.json(updater.state(), { headers });
        const action = actions[pathname];
        if (!action) return handler(request);
        // An image in a message could ask for the address, but not post to it.
        if (request.method !== "POST") return new Response(null, { status: 405, headers });
        return Response.json(await action(), { headers });
    };
}
