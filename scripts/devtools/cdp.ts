// SPDX-License-Identifier: GPL-3.0-or-later
// DevTools protocol over --remote-debugging-pipe: NUL-delimited JSON.

import type { Readable, Writable } from "node:stream";

interface Call {
    method: string;
    resolve(result: any): void;
    reject(error: Error): void;
    timer: NodeJS.Timeout;
}

export function createPipeClient(write: Writable, read: Readable, onEvent: (message: any) => void, timeout = 30_000) {
    const calls = new Map<number, Call>();
    let nextId = 1;
    let buffer = "";
    let closed = false;

    function settle(id: number): Call | undefined {
        const call = calls.get(id);
        if (call) {
            calls.delete(id);
            clearTimeout(call.timer);
        }
        return call;
    }

    function close() {
        closed = true;
        for (const id of [...calls.keys()]) {
            const call = settle(id)!;
            call.reject(new Error(`${call.method}: pipe closed`));
        }
    }

    read.setEncoding("utf8");
    read.on("data", (chunk: string) => {
        const parts = (buffer + chunk).split("\0");
        buffer = parts.pop()!;
        for (const part of parts) {
            const message = JSON.parse(part);
            if (message.id === undefined) {
                onEvent(message);
                continue;
            }
            const call = settle(message.id);
            if (message.error) call?.reject(new Error(`${call.method}: ${message.error.message}`));
            else call?.resolve(message.result);
        }
    });
    for (const event of ["end", "close", "error"]) read.on(event, close);
    write.on("error", close);

    return {
        send(method: string, params: object = {}, sessionId?: string): Promise<any> {
            if (closed) return Promise.reject(new Error(`${method}: pipe closed`));
            const id = nextId++;
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => settle(id)?.reject(new Error(`${method} timed out`)), timeout);
                calls.set(id, { method, resolve, reject, timer });
                write.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
            });
        },
    };
}
