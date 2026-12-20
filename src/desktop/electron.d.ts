// SPDX-License-Identifier: GPL-3.0-or-later
// The few Electron APIs Solder calls. Fluxer supplies Electron itself.

declare module "electron" {
    interface Session {
        registerPreloadScript(script: { type: "frame"; filePath: string }): string;
    }
    export const app: {
        getAppPath(): string;
        commandLine: { appendSwitch(name: string): void };
        on(event: "session-created", listener: (session: Session) => void): void;
        on(event: "quit", listener: () => void): void;
        hasSingleInstanceLock(): boolean;
        whenReady(): Promise<void>;
    };
    export const net: {
        fetch(url: string, init?: RequestInit): Promise<Response>;
    };
    export const protocol: {
        handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void;
    };
    export const BrowserWindow: {
        getAllWindows(): { webContents: { executeJavaScript(code: string): Promise<unknown> } }[];
    };
    export const powerMonitor: {
        getSystemIdleTime(): number;
        on(event: "suspend" | "resume" | "lock-screen" | "unlock-screen", listener: () => void): void;
    };
    export const session: { defaultSession: Session };
}
