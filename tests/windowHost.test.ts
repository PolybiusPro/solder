import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";

import type { View } from "../src/desktop/installerWindow.ts";
import { openWindow, SCRIPT } from "../src/desktop/windowHost.ts";

const VIEW: View = { folder: "C:\\Users\\J\u00f6rg\\current", text: "Line one\nline two", tone: "plain", install: "Install", canInstall: true, canRemove: false, busy: false };

/** A Node program in place of PowerShell. It has the connection as `pipe` and gets views as `on(view)`. */
const stand = (body: string) => (path: string) =>
    spawn(
        process.execPath,
        ["-e", `const pipe = require("net").connect(process.argv[1]); let on = () => {}; const say = click => pipe.write(JSON.stringify(click) + "\\n");
        require("readline").createInterface({ input: pipe }).on("line", line => on(JSON.parse(line))); ${body}`, path],
        { stdio: ["ignore", "ignore", "inherit"] },
    );

test("views go to the window and clicks come back", async () => {
    const window = await openWindow("Solder", stand('on = view => { say({ type: "typed", folder: view.folder }); say({ type: "install", folder: view.text }); };'));
    window.show(VIEW);
    assert.deepEqual(await window.next(), { type: "typed", folder: VIEW.folder });
    assert.deepEqual(await window.next(), { type: "install", folder: VIEW.text });
    window.close();
    assert.equal(await window.next(), undefined);
});

test("a window that goes away counts as closed, and can still be told things", async () => {
    const window = await openWindow("Solder", stand('say({ type: "install", folder: "x" }); pipe.end(); setTimeout(() => process.exit(), 50);'));
    assert.equal((await window.next())?.type, "install", "what was clicked before is not lost");
    assert.equal(await window.next(), undefined);
    window.show(VIEW);
    assert.equal(await window.next(), undefined);
});

test("a window that never opens is an error", async () => {
    await assert.rejects(openWindow("Solder", () => spawn(process.execPath, ["-e", "process.exit(3)"])), /3/);
    await assert.rejects(openWindow("Solder", () => spawn("/no/such/program")), /ENOENT/);
});

test("the script holds no double quotes, which are lost on the way to PowerShell", () => {
    assert.doesNotMatch(SCRIPT, /"/);
    assert.doesNotMatch(SCRIPT, /[^\x00-\x7f]/);
});
