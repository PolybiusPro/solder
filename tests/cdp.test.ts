import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createPipeClient } from "../scripts/devtools/cdp.ts";

function pipe(onEvent: (message: any) => void = () => {}) {
    const write = new PassThrough();
    const read = new PassThrough();
    const sent: any[] = [];
    write.on("data", chunk => sent.push(...String(chunk).split("\0").filter(Boolean).map(part => JSON.parse(part))));
    return { client: createPipeClient(write, read, onEvent), read, sent };
}

const reply = (read: PassThrough, message: object) => read.write(JSON.stringify(message) + "\0");

test("matches replies to calls by id", async () => {
    const { client, read, sent } = pipe();
    const first = client.send("A.one");
    const second = client.send("A.two", { x: 1 }, "session");
    reply(read, { id: sent[1].id, result: "two" });
    reply(read, { id: sent[0].id, result: "one" });
    assert.deepEqual(await Promise.all([first, second]), ["one", "two"]);
    assert.equal(sent[1].sessionId, "session");
});

test("reassembles split chunks, including split characters, and passes events on", async () => {
    const events: any[] = [];
    const { read } = pipe(message => events.push(message));
    const bytes = Buffer.from(JSON.stringify({ method: "Target.x", params: { title: "\u00e9" } }) + "\0");
    const split = bytes.indexOf(0xc3) + 1;
    read.write(bytes.subarray(0, split));
    read.write(bytes.subarray(split));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(events[0].params.title, "\u00e9");
});

test("rejects on an error reply", async () => {
    const { client, read, sent } = pipe();
    const call = client.send("A.bad");
    reply(read, { id: sent[0].id, error: { message: "nope" } });
    await assert.rejects(call, /A\.bad: nope/);
});

test("rejects pending and later calls once the pipe ends", async () => {
    const { client, read } = pipe();
    const call = client.send("A.slow");
    read.end();
    await assert.rejects(call, /closed/);
    await assert.rejects(client.send("A.after"), /closed/);
});

test("gives up on a call that is never answered", async () => {
    const write = new PassThrough();
    const client = createPipeClient(write, new PassThrough(), () => {}, 10);
    await assert.rejects(client.send("A.silent"), /timed out/);
});
