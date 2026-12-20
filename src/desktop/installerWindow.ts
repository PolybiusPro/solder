// SPDX-License-Identifier: GPL-3.0-or-later
// What the Windows installer's window shows and does. Drawing it is left to windowHost.ts.

import { status } from "./install.ts";
import { change, type Machine, openIn } from "./setup.ts";

export interface View {
    /** Put in the folder box, which is left as it is if this is missing. */
    folder?: string;
    text: string;
    tone: "plain" | "good" | "bad";
    /** What the install button reads. */
    install: "Install" | "Update";
    canInstall: boolean;
    canRemove: boolean;
    /** Nothing can be clicked, and the window not closed. */
    busy: boolean;
}

/** The folder is what the box held at the time. */
export interface Click {
    type: "typed" | "browsed" | "install" | "remove";
    folder: string;
}

export interface InstallerWindow {
    show(view: View): void;
    /** The next click, or undefined once the window is closed. */
    next(): Promise<Click | undefined>;
}

export interface Tools {
    find(): Promise<string | undefined>;
    /** The app folder that a path means, if Fluxer is there. */
    folder(path: string): string | undefined;
    machine(dir: string, say: (text: string) => void): Machine;
}

const NOTHING = { tone: "plain", install: "Install", canInstall: false, canRemove: false, busy: false } as const;

function explain(error: unknown, dir: string): string {
    const { code, message } = error as NodeJS.ErrnoException;
    return code === "EPERM" || code === "EACCES" ? `Windows does not allow changing ${dir}.` : message;
}

/** The buttons that suit this Fluxer. */
function buttons(dir: string): Omit<View, "text"> {
    const patched = status(dir) === "patched";
    return { ...NOTHING, install: patched ? "Update" : "Install", canInstall: true, canRemove: patched };
}

function failed(error: unknown, dir: string): View {
    let view: Omit<View, "text"> = { ...NOTHING, canInstall: true };
    try {
        view = buttons(dir);
    } catch {
        // Fluxer's archive cannot be read. What went wrong first is what to show.
    }
    return { ...view, text: explain(error, dir), tone: "bad" };
}

export async function runWindow(window: InstallerWindow, tools: Tools): Promise<void> {
    function look(path: string): View {
        const dir = tools.folder(path);
        if (!dir) {
            return path.trim()
                ? { ...NOTHING, text: "Fluxer is not in this folder.", tone: "bad" }
                : { ...NOTHING, text: "Fluxer was not found. Choose Fluxer.exe with Browse, or install Fluxer first." };
        }
        try {
            const view = buttons(dir);
            const here = view.canRemove ? "Solder is installed here." : "Fluxer is here, without Solder.";
            const open = openIn(tools.machine(dir, () => {})).length > 0;
            return { ...view, text: open ? `${here} Fluxer is open. It will be closed and opened again, so leave any call first.` : here };
        } catch (error) {
            return failed(error, dir);
        }
    }

    async function work({ type, folder }: Click): Promise<View> {
        const dir = tools.folder(folder);
        // The box may have changed since the buttons were drawn.
        if (!dir || (type === "remove" && status(dir) !== "patched")) return look(folder);
        const machine = tools.machine(dir, text => window.show({ ...NOTHING, text, busy: true }));
        try {
            const text = await change(machine, type === "remove" ? "uninstall" : "install");
            return { ...buttons(dir), text, tone: "good" };
        } catch (error) {
            return failed(error, dir);
        }
    }

    window.show({ ...NOTHING, text: "Looking for Fluxer..." });
    const found = (await tools.find()) ?? "";
    window.show({ ...look(found), folder: found });
    for (let click = await window.next(); click; click = await window.next()) {
        if (click.type === "typed") window.show(look(click.folder));
        else if (click.type === "browsed") window.show({ ...look(click.folder), folder: tools.folder(click.folder) ?? click.folder });
        else window.show(await work(click));
    }
}
