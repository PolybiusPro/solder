// SPDX-License-Identifier: GPL-3.0-or-later
// Makes dist/SolderInstaller.exe, on any system, from the output of build.mjs: the Windows
// node.exe of the version running this, with the installer inside as a single executable application.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";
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
const ENGLISH = { lang: 1033, codepage: 1200 };

async function download(url: string): Promise<Buffer> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
}

async function nodeForWindows(): Promise<Buffer> {
    const file = join(CACHE, `node-${process.version}-win-x64.exe`);
    const sums = (await download(`${NODE}/SHASUMS256.txt`)).toString();
    const expected = /^(\w{64}) {2}win-x64\/node\.exe$/m.exec(sums)?.[1];
    const good = (data: Buffer) => createHash("sha256").update(data).digest("hex") === expected;
    if (existsSync(file)) {
        const kept = readFileSync(file);
        if (good(kept)) return kept;
    }
    const data = await download(`${NODE}/win-x64/node.exe`);
    if (!good(data)) throw new Error("node.exe does not match its published checksum");
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(file, data);
    return data;
}

const node = await nodeForWindows();

await build({
    entryPoints: ["src/desktop/installer.ts"],
    outfile: "dist/installer.cjs",
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node24",
    legalComments: "inline",
});
const config = "dist/installer.json";
writeFileSync(config, JSON.stringify({
    main: "dist/installer.cjs",
    output: "dist/installer.blob",
    disableExperimentalSEAWarning: true,
    // Both would tie the result to the system it is built on.
    useSnapshot: false,
    useCodeCache: false,
    assets: Object.fromEntries(["main.mjs", "preload.cjs", "solder.mjs"].map(name => [name, `dist/${name}`])),
}));
execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });

// Node's signature would no longer hold, so it is left out.
const exe = NtExecutable.from(node, { ignoreCert: true });
const resources = NtExecutableResource.from(exe);
const blob = readFileSync("dist/installer.blob");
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
writeFileSync("dist/SolderInstaller.exe", result);
for (const name of ["installer.cjs", "installer.json", "installer.blob"]) rmSync(join("dist", name));
console.log(`dist/SolderInstaller.exe  ${(result.length / 1e6).toFixed(0)} MB`);
