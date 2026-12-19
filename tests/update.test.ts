import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { keepAfterUpdates } from "../src/desktop/update.ts";

function setup(present = true) {
    const solder = join(mkdtempSync(join(tmpdir(), "solder-update-")), "solder.mjs");
    if (present) writeFileSync(solder, "");
    const env: NodeJS.ProcessEnv = {};
    const calls: unknown[][] = [];
    const asNode: unknown[] = [];
    let fail = false;
    class UpdateManager {
        waitExitThenApplyUpdate(...args: unknown[]) {
            calls.push(args);
            asNode.push(env.ELECTRON_RUN_AS_NODE);
            if (fail) throw new Error("no");
        }
    }
    class VelopackApp {
        auto = true;
        setAutoApplyOnStartup(on: boolean) {
            this.auto = on;
            return this;
        }
        run() {
            calls.push(["run", this.auto]);
        }
    }
    keepAfterUpdates({ UpdateManager, VelopackApp }, solder, env);
    return { solder, env, calls, asNode, manager: new UpdateManager(), app: new VelopackApp(), breakIt: () => (fail = true) };
}

test("an update applied on quitting starts the new version as Node, only to patch it", () => {
    const { solder, env, calls, asNode, manager } = setup();
    manager.waitExitThenApplyUpdate("update", true, false);
    assert.deepEqual(calls, [["update", true, true, [solder, "updated"]]]);
    assert.deepEqual(asNode, ["1"]);
    assert.equal("ELECTRON_RUN_AS_NODE" in env, false, "later children are not affected");
});

test("an update that restarts Fluxer starts it once patched, with its arguments", () => {
    const { solder, calls, manager } = setup();
    manager.waitExitThenApplyUpdate("update", true, true, ["--hidden"]);
    manager.waitExitThenApplyUpdate("update");
    assert.deepEqual(calls[0], ["update", true, true, [solder, "updated", "--start", "--hidden"]]);
    assert.deepEqual(calls[1], ["update", false, true, [solder, "updated", "--start"]], "Velopack restarts by default");
});

test("without Solder's files the update goes ahead as Fluxer asked", () => {
    const { calls, asNode, manager } = setup(false);
    manager.waitExitThenApplyUpdate("update", true, false);
    assert.deepEqual(calls, [["update", true, false, []]]);
    assert.deepEqual(asNode, [undefined]);
});

test("a failed update is reported to Fluxer and leaves the environment clean", () => {
    const { env, manager, breakIt } = setup();
    breakIt();
    assert.throws(() => manager.waitExitThenApplyUpdate("update"), /no/);
    assert.equal("ELECTRON_RUN_AS_NODE" in env, false);
});

test("a waiting update is not applied at startup, where Solder could not follow it", () => {
    const { calls, app } = setup();
    app.run();
    assert.deepEqual(calls, [["run", false]]);
});
