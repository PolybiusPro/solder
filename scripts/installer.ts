// SPDX-License-Identifier: GPL-3.0-or-later
// Makes the installers, on any system, from the output of build.mjs. Each is the Node of the version
// running this with an installer inside, as a single executable application. Names given as arguments
// limit it to those: win-x64, linux-x64, linux-arm64.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";
import { inject } from "postject";
import { NtExecutable, NtExecutableResource, Resource } from "resedit";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const CACHE = "node_modules/.cache/solder";
const NODE = `https://nodejs.org/dist/${process.version}`;
// Both are fixed by Node. The digit after the fuse says whether there is an application to run.
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";
const RESOURCE = "NODE_SEA_BLOB";
const RCDATA = 10;
const ICON = 3;
const ICON_GROUP = 14;
/** A program with windows of its own, for which no terminal is opened. */
const WINDOWED = 2;
const ENGLISH = { lang: 1033, codepage: 1200 };

let sums: string | undefined;

async function download(url: string): Promise<Buffer> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
}

/** A file of this Node release, checked against its published checksum. */
async function released(name: string): Promise<Buffer> {
    sums ??= (await download(`${NODE}/SHASUMS256.txt`)).toString();
    const expected = sums.split("\n").find(line => line.slice(66) === name)?.slice(0, 64);
    const good = (data: Buffer) => createHash("sha256").update(data).digest("hex") === expected;
    const file = join(CACHE, `${process.version}-${name.replaceAll("/", "-")}`);
    if (existsSync(file)) {
        const kept = readFileSync(file);
        if (good(kept)) return kept;
    }
    const data = await download(`${NODE}/${name}`);
    if (!good(data)) throw new Error(`${name} does not match its published checksum`);
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(file, data);
    return data;
}

/** The installer and Solder's files, in the form Node runs from inside itself. */
async function application(entry: string, assets: string[]): Promise<Buffer> {
    const [script, config, output] = ["cjs", "json", "blob"].map(kind => `dist/installer.${kind}`) as [string, string, string];
    await build({
        entryPoints: [entry],
        outfile: script,
        bundle: true,
        format: "cjs",
        platform: "node",
        target: "node24",
        legalComments: "inline",
        define: { SOLDER_VERSION: JSON.stringify(version) },
    });
    writeFileSync(config, JSON.stringify({
        main: script,
        output,
        disableExperimentalSEAWarning: true,
        // Both would tie the result to the system it is built on.
        useSnapshot: false,
        useCodeCache: false,
        assets: Object.fromEntries(assets.map(name => [name, `dist/${name}`])),
    }));
    execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: ["ignore", "ignore", "inherit"] });
    const blob = readFileSync(output);
    for (const file of [script, config, output]) rmSync(file);
    return blob;
}

async function windows(blob: Buffer): Promise<string> {
    // Node's signature would no longer hold, so it is left out.
    const exe = NtExecutable.from(await released("win-x64/node.exe"), { ignoreCert: true });
    exe.newHeader.optionalHeader.subsystem = WINDOWED;
    const resources = NtExecutableResource.from(exe);
    // Node's name and icon would pass this off as Node.
    resources.entries = resources.entries.filter(({ type }) => type !== ICON && type !== ICON_GROUP);
    resources.entries.push({
        type: RCDATA,
        id: RESOURCE,
        ...ENGLISH,
        bin: blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength) as ArrayBuffer,
    });
    const [info] = Resource.VersionInfo.fromEntries(resources.entries);
    if (!info) throw new Error("node.exe has no version resource");
    const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
    info.setFileVersion(major, minor, patch, 0);
    info.setProductVersion(major, minor, patch, 0);
    for (const language of info.getAllLanguagesForStringValues()) {
        info.setStringValues(language, {
            FileDescription: "Solder installer",
            ProductName: "Solder",
            CompanyName: "Solder",
            InternalName: "SolderInstaller",
            OriginalFilename: "SolderInstaller.exe",
            LegalCopyright: "GPL-3.0-or-later. Contains Node.js, copyright Node.js contributors.",
            FileVersion: version,
            ProductVersion: version,
        });
    }
    info.outputToResourceEntries(resources.entries);
    resources.outputResource(exe);

    const result = Buffer.from(exe.generate());
    const fuse = result.indexOf(`${FUSE}:0`);
    if (fuse < 0 || result.indexOf(`${FUSE}:0`, fuse + 1) >= 0) throw new Error("cannot tell where node.exe keeps its fuse");
    result.write("1", fuse + FUSE.length + 1);
    const file = "dist/SolderInstaller.exe";
    writeFileSync(file, result);
    return file;
}

/** Compressed, as install.sh unpacks it. */
async function linux(arch: string, blob: Buffer): Promise<string> {
    const name = `node-${process.version}-linux-${arch}`;
    const archive = await released(`${name}.tar.gz`);
    const node = execFileSync("tar", ["-xzOf", "-", `${name}/bin/node`], { input: archive, maxBuffer: 1 << 28 });
    const file = `dist/solder-installer-linux-${arch}`;
    writeFileSync(file, node);
    chmodSync(file, 0o755);
    await inject(file, RESOURCE, blob, { sentinelFuse: FUSE });
    writeFileSync(`${file}.gz`, gzipSync(readFileSync(file), { level: 9 }));
    rmSync(file);
    return `${file}.gz`;
}

const targets: Record<string, () => Promise<string>> = {
    "win-x64": async () => windows(await application("src/desktop/installer.ts", ["main.mjs", "preload.cjs", "solder.mjs"])),
};
for (const arch of ["x64", "arm64"]) {
    targets[`linux-${arch}`] = async () =>
        linux(arch, await application("src/desktop/linuxInstaller.ts", ["main.mjs", "preload.cjs", "solder.mjs"]));
}

const chosen = process.argv.slice(2);
for (const name of chosen.length ? chosen : Object.keys(targets)) {
    const target = targets[name];
    if (!target) throw new Error(`no such target: ${name}`);
    const file = await target();
    console.log(`${file}  ${(readFileSync(file).length / 1e6).toFixed(0)} MB`);
}
