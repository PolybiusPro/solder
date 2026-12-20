// SPDX-License-Identifier: GPL-3.0-or-later
import { chmodSync, readFileSync, writeFileSync } from "node:fs";

import { build } from "esbuild";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const shared = { bundle: true, logLevel: "info", legalComments: "inline" };

await build({
    ...shared,
    entryPoints: ["src/core/index.ts"],
    outfile: "dist/inject.js",
    format: "iife",
    platform: "browser",
    target: "chrome140",
});

const node = { ...shared, format: "esm", platform: "node", target: "node24" };

// Not in solder.mjs, where every release would then look like a new patcher for root.
const define = { SOLDER_VERSION: JSON.stringify(version) };
await build({ ...node, entryPoints: ["src/desktop/main.ts"], outfile: "dist/main.mjs", external: ["electron"], define });

await build({
    ...node,
    entryPoints: ["src/desktop/cli.ts"],
    outfile: "dist/solder.mjs",
    banner: { js: "#!/usr/bin/env node" },
});

// The preload may be sandboxed, without file access, so it carries the page script itself.
const script = JSON.stringify(readFileSync("dist/inject.js", "utf8"));
writeFileSync("dist/preload.cjs", `require("electron").webFrame.executeJavaScript(${script});\n`);

chmodSync("dist/solder.mjs", 0o755);
