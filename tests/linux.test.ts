import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest } from "node:test";

import { writeAsar } from "../src/desktop/asar.ts";
import { install, status } from "../src/desktop/install.ts";
import { findFluxer, packagesChanging, running } from "../src/desktop/linux.ts";
import { type LinuxMachine, linuxSetup } from "../src/desktop/linuxSetup.ts";
import { repatch } from "../src/desktop/repatch.ts";
import { rootInstall, rootUninstall, serviceInstalled, type System, unitFiles } from "../src/desktop/service.ts";

// Paths and links here are Linux ones.
const test = (name: string, run: () => void | Promise<void>) => nodeTest(name, { skip: process.platform === "win32" }, run);

const temp = () => mkdtempSync(join(tmpdir(), "solder-linux-"));
const stock = (version = "1") => writeAsar({ "package.json": JSON.stringify({ main: "main.js", version }), "main.js": "" });
const app = (dir: string) => join(dir, "resources", "app.asar");

function fluxer(dir = temp()) {
    mkdirSync(join(dir, "resources", "app.asar.unpacked"), { recursive: true });
    writeFileSync(app(dir), stock());
    writeFileSync(join(dir, "fluxer"), "");
    chmodSync(join(dir, "fluxer"), 0o755);
    return dir;
}

function proc(...list: { exe?: string; args?: string[]; comm?: string }[]) {
    const folder = temp();
    list.forEach(({ exe, args = [], comm = "x" }, index) => {
        // Ids no real process has, so none is taken for this one.
        const own = join(folder, String(1e9 + index));
        mkdirSync(own);
        if (exe) symlinkSync(exe, join(own, "exe"));
        writeFileSync(join(own, "cmdline"), args.join("\0"));
        writeFileSync(join(own, "comm"), `${comm}\n`);
    });
    return folder;
}

test("Fluxer is found through its command, then in the usual folders", () => {
    const dir = fluxer();
    const bin = temp();
    symlinkSync(join(dir, "fluxer"), join(bin, "fluxer"));
    const other = fluxer();
    assert.equal(findFluxer(`relative:/nonexistent:${bin}`, [other]), dir);
    assert.equal(findFluxer("", ["/nonexistent", other]), other);
    assert.equal(findFluxer("", []), undefined);
    // A command that is a script elsewhere says nothing about the folder.
    const script = temp();
    writeFileSync(join(script, "fluxer"), "#!/bin/sh\n");
    chmodSync(join(script, "fluxer"), 0o755);
    assert.equal(findFluxer(script, [other]), other);
});

test("Fluxer counts as running even when an update replaced it, but not as the patching service", () => {
    assert.equal(running("/opt/Fluxer", proc({ exe: "/opt/Fluxer/fluxer" })), true);
    assert.equal(running("/opt/Fluxer", proc({ exe: "/opt/Fluxer/fluxer (deleted)" })), true);
    assert.equal(running("/opt/Fluxer", proc({ exe: "/opt/Other/fluxer" }, {})), false);
    const service = { exe: "/opt/Fluxer/fluxer", args: ["/opt/Fluxer/fluxer", "/lib/solder.mjs", "repatch"] };
    assert.equal(running("/opt/Fluxer", proc(service)), false);
});

test("a package manager at work is noticed", () => {
    assert.equal(packagesChanging(proc({ comm: "bash" }, { comm: "dpkg" })), true);
    assert.equal(packagesChanging(proc({ comm: "bash" })), false);
});

/** Runs repatch with a step taken at each pause. */
async function patching(dir: string, steps: (() => void)[], state = { busy: false, open: false }) {
    let pauses = 0;
    const result = await repatch(dir, "/home/dude/main.mjs", {
        busy: () => state.busy,
        running: () => state.open,
        async wait() {
            if (pauses > 50) throw new Error("waits forever");
            steps[pauses++]?.();
        },
    });
    return { result, pauses };
}

test("an updated Fluxer is patched once its archive has stopped changing", async () => {
    const dir = fluxer();
    const { result, pauses } = await patching(dir, [
        () => writeFileSync(app(dir), stock().subarray(0, 40)),
        () => writeFileSync(app(dir), stock("22")),
    ]);
    assert.equal(result, "patched");
    assert.equal(pauses, 3);
    assert.equal(status(dir), "patched");
    assert.deepEqual(readFileSync(join(dir, "resources", "_app.asar")), stock("22"));
});

test("patching waits for the package manager and for Fluxer to be closed", async () => {
    const dir = fluxer();
    const state = { busy: true, open: true };
    const seen: string[] = [];
    const look = () => void seen.push(status(dir));
    const { pauses } = await patching(dir, [look, look, () => (state.busy = false), look, look, () => (state.open = false)], state);
    assert.equal(pauses, 6);
    assert.deepEqual(new Set(seen), new Set(["stock"]));
    assert.equal(status(dir), "patched");
});

test("a patched or removed Fluxer is left alone at once", async () => {
    const dir = fluxer();
    install(dir, "/home/dude/main.mjs");
    const before = statSync(app(dir)).ino;
    assert.deepEqual(await patching(dir, []), { result: "patched", pauses: 0 });
    assert.equal(statSync(app(dir)).ino, before);
    rmSync(dir, { recursive: true });
    assert.deepEqual(await patching(dir, []), { result: "gone", pauses: 0 });
});

function system() {
    const root = temp();
    const calls: string[] = [];
    const fake: System = { lib: join(root, "lib"), units: join(root, "units"), systemd: true, systemctl: (...args) => void calls.push(args.join(" ")) };
    mkdirSync(fake.units);
    return { fake, calls };
}

test("the root step patches and sets up the service, and undoes both", () => {
    const dir = fluxer();
    const { fake, calls } = system();
    assert.equal(rootInstall(dir, "/home/dude/main.mjs", "// patcher", fake, () => true), true);
    assert.equal(status(dir), "patched");
    assert.equal(readFileSync(join(fake.lib, "solder.mjs"), "utf8"), "// patcher");
    assert.deepEqual(readdirSync(fake.units).sort(), ["solder-repatch.path", "solder-repatch.service"]);
    assert.deepEqual(calls.splice(0), ["daemon-reload", "enable solder-repatch.service", "enable --now solder-repatch.path"]);
    assert.equal(serviceInstalled(fake), true);

    rootUninstall(dir, fake);
    assert.equal(status(dir), "stock");
    assert.equal(serviceInstalled(fake), false);
    assert.deepEqual(readdirSync(fake.units), []);
    assert.deepEqual(calls, ["disable --now solder-repatch.path solder-repatch.service", "daemon-reload"]);
});

test("no service runs a Fluxer that someone other than root could change, or without systemd", () => {
    const dir = fluxer();
    const { fake, calls } = system();
    if (process.getuid!() !== 0) assert.equal(rootInstall(dir, "/m.mjs", "", fake), false, "the folder is not root's");
    assert.equal(rootInstall(dir, "/m.mjs", "", { ...fake, systemd: false }, () => true), false);
    assert.equal(status(dir), "patched");
    assert.deepEqual([calls, serviceInstalled(fake)], [[], false]);
});

test("unit files quote odd folder names and refuse line breaks", () => {
    const { "solder-repatch.service": service, "solder-repatch.path": path } = unitFiles('/opt/50% $off "x"', "/home/a b/main.mjs", "/lib");
    assert.match(service!, /^ExecStart="\/opt\/50%% \$\$off \\"x\\"\/fluxer" "\/lib\/solder\.mjs" repatch .* "\/home\/a b\/main\.mjs"$/m);
    assert.match(path!, /^PathChanged=\/opt\/50%% \$off "x"\/resources\/app\.asar$/m);
    assert.throws(() => rootInstall("/opt/a\nUser=x", "/m.mjs", ""), /line break/);
});

function machine(more: Partial<LinuxMachine> = {}) {
    const said: string[] = [];
    const root: string[][] = [];
    const fake: LinuxMachine = {
        uid: 1000,
        dir: fluxer(),
        flatpak: false,
        home: join(temp(), "share", "solder"),
        files: { "main.mjs": "// main", "preload.cjs": "// preload" },
        writable: () => false,
        running: () => false,
        serviceInstalled: () => false,
        asRoot: (...args) => void root.push(args),
        say: text => void said.push(text),
        ...more,
    };
    return { fake, root, text: () => said.join("\n") };
}

test("installing writes Solder's files as the user and patches as root", () => {
    const { fake, root } = machine();
    linuxSetup(fake);
    assert.deepEqual(readdirSync(fake.home).sort(), ["main.mjs", "preload.cjs"]);
    assert.deepEqual(root, [["install", fake.dir, join(fake.home, "main.mjs")]]);
    linuxSetup(fake, "uninstall");
    assert.deepEqual(root[1], ["uninstall", fake.dir]);
    assert.equal(existsSync(fake.home), false);
});

test("a Fluxer the user owns is patched without root, and says what that means", () => {
    const { fake, root, text } = machine({ writable: () => true });
    linuxSetup(fake);
    assert.equal(status(fake.dir!), "patched");
    assert.match(text(), /again whenever Fluxer is updated/);
    linuxSetup(fake, "uninstall");
    assert.equal(status(fake.dir!), "stock");
    assert.deepEqual(root, []);
});

test("it refuses root, a running Fluxer and unknown commands, changing nothing", () => {
    for (const [more, command, message] of [
        [{ uid: 0 }, "install", /not as root/],
        [{ running: () => true }, "install", /Quit it/],
        [{}, "dance", /usage/],
        [{ dir: undefined }, "install", /not found/],
        [{ dir: undefined, flatpak: true }, "install", /Flatpak/],
    ] as const) {
        const { fake, root } = machine(more);
        assert.throws(() => linuxSetup(fake, command), message);
        assert.deepEqual([root, existsSync(fake.home)], [[], false]);
    }
});

test("Solder can be removed after Fluxer is gone", () => {
    const { fake, root } = machine();
    linuxSetup(fake);
    linuxSetup({ ...fake, dir: undefined, serviceInstalled: () => true }, "uninstall");
    assert.deepEqual(root[1], ["uninstall"]);
    assert.equal(existsSync(fake.home), false);
});
