# Solder desktop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task.

**Goal:** `solder` starts Fluxer desktop with plugins, a settings page and one demo plugin.

**Architecture:** A Node launcher drives Fluxer over `--remote-debugging-pipe` and injects one bundled script. The script hooks the rspack runtime, resolves modules through `module-map.json`, patches factory source and overrides exports.

**Tech Stack:** TypeScript run by Node 24 type stripping, `node:test`, esbuild.

**Spec:** `docs/superpowers/specs/2026-12-13-solder-design.md`

## Global Constraints

- No file under `/usr/lib/fluxer` or `~/.config/fluxer` is modified. No root.
- Pipe only, never a debugging port.
- Never read or send the account token. No network requests other than same-origin `/module-map.json` and `/version.json`.
- GPL-3.0-or-later. SPDX header on source files; credit Vencord where code is adapted.
- `git init` only. Commits are the user's call.
- Erasable TypeScript syntax only, `.ts` import extensions.

## Proven by the spike (2026-12-13)

- The hook on `Function.prototype.m` sees 2630 factories on the login page; the require function's source contains `exports:{}`.
- `Page.setBypassCSP` + `Page.addScriptToEvaluateOnNewDocument` + `Page.reload` works. The page URL scheme is `fluxer-app:`.
- A synchronous XHR for `/module-map.json` works and matches `/version.json`.
- The DevTools `Fetch` domain does not intercept `fluxer-app:`, so CSP cannot be narrowed. Full bypass it is.

## Review Focus

1. Fluxer already running: the launcher says so and exits non-zero, no hang.
2. A Fluxer update makes a patch match nothing or produce bad syntax: reported, app loads.
3. Module map missing or version mismatch: no patches, app loads.
4. A plugin throws in `start`, `stop` or `wrap`: other plugins and the app keep working.
5. Corrupt `solder:plugins` in localStorage: defaults are used.

---

### Task 1: Module map and patcher

**Files:** Create `package.json`, `tsconfig.json`, `.gitignore`, `src/core/types.ts`, `src/core/moduleMap.ts`, `src/core/patcher.ts`; test `tests/moduleMap.test.ts`, `tests/patcher.test.ts`.

**Produces:**
- `types.ts`: `ModuleMap {build:{version}; modules: Record<string, ModuleEntry>}`, `ModuleEntry {id?; concatenatedInto?; exportMap?}`, `Patch {module; find: string|RegExp; replace}`, `Override {module; exportName; wrap(original)}`, `Plugin {name; description; required?; enabledByDefault?; patches?; overrides?; start?; stop?}`.
- `resolveModule(map, sourcePath): {id: string; exportMap?: Record<string,string>} | null` (concatenated modules resolve to the container, without `exportMap`).
- `loadModuleMap(get: (url: string) => string): ModuleMap` (throws on version mismatch).
- `patchSource(source, patches): {source: string; applied: Patch[]}`; `compileFactory(source): Function` (function, arrow and method shorthand).

- [x] Tests: direct, concatenated and unknown resolution; version mismatch throws `/version/`; string patch replaces every occurrence; regex patch; unmatched patch absent from `applied`; all three factory shapes compile and run.
- [x] Run `node --test "tests/*.test.ts"`, see failures, implement, see passes.

### Task 2: Hook and registry

**Files:** Create `src/core/hook.ts`, `src/core/solder.ts`, `src/core/settings.ts`; test `tests/hook.test.ts`, `tests/solder.test.ts`, helper `tests/fakeRuntime.ts`.

**Consumes:** Task 1.

**Produces:**
- `installHook(wrap: (id: string, factory: Function) => Function, onRequire: (require: Function) => void): () => void` (returns uninstall). Covers factories present at `.m` assignment and added later.
- `loadEnabled(storage, plugins): Set<string>`, `saveEnabled(storage, names)`; key `solder:plugins`, value `{"name": boolean}`.
- `createSolder({map: ModuleMap|null, plugins, storage, warn}): Solder` with `wrapFactory(id, factory)`, `find(module, exportName?): unknown` (undefined until the module has run; never forces execution), `startPlugins()`, `isEnabled(name)`, `setEnabled(name, on)`, `plugins`, `errors: string[]`, `unmatched(): string[]`.
- Overrides wrap the `require.d` getter handed to the target factory; the wrapper result is cached; a throwing `wrap` yields the original.

- [x] Tests (through the fake runtime): early and late factories are wrapped; patch changes a module's export; disabled plugin does nothing; override replaces an export; throwing `wrap`, `start`, `stop` are recorded and isolated; bad patch leaves the original factory; `map: null` changes nothing; corrupt storage gives defaults; `find` is undefined before the module runs.
- [x] Fail, implement, pass.

### Task 3: Page entry and plugins

**Files:** Create `src/core/index.ts`, `src/plugins/index.ts`, `src/plugins/settingsPage.ts`, `src/plugins/demo.ts`; test `tests/plugins.test.ts`.

**Consumes:** `createSolder`, `installHook`, `loadModuleMap`.

**Produces:** `window.Solder` (the `Solder` object plus `require`).

- `settingsPage` (required): overrides `getSettingsTabs` in `fluxer_app/src/features/user/components/settings_utils/SettingsConstants.tsx` to append `{type:"solder", category:"app_settings", label:"Solder", icon}`; overrides `getSettingsTabComponent` in `.../settings_utils/DesktopSettingsTabs.ts` to return the Solder tab for `"solder"`. React comes from `npm/react/cjs/react.production.js`. The tab lists each plugin with a checkbox (required ones disabled), a reload button, unmatched patches and errors.
- `demo` (`enabledByDefault`): patch on `fluxer_app/src/features/app/components/layout/NativeTitlebar.tsx` adding `data-solder` next to `"app.native-titlebar.left"`; `start`/`stop` add and remove the style that shows "soldered" there.

- [x] Tests: tab appended once and originals kept; component override returns the Solder tab only for `"solder"`; demo patch turns `{"data-flx":"app.native-titlebar.left"}` into an object with `data-solder`.
- [x] Fail, implement, pass.

### Task 4: Launcher, build and live check

**Files:** Create `src/launcher/cdp.ts`, `src/launcher/launch.ts`, `src/launcher/main.ts`, `build.mjs`, `scripts/smoke.ts`, `README.md`, `LICENSE`; test `tests/cdp.test.ts`.

**Produces:**
- `createPipeClient(write, read, onEvent): {send(method, params?, sessionId?): Promise<any>}` (NUL-delimited JSON, 30 s timeout, rejects when the pipe ends).
- `launch({script, env, command}): {send, exited, pages}`: attaches to every `fluxer-app:` page including later ones, bypasses CSP, adds the script, reloads once.
- `main`: `SOLDER_FLUXER` overrides `/usr/bin/fluxer`; early exit with no page prints "Fluxer is already running. Quit it from the tray and run solder again." and exits 1.
- `build.mjs`: `dist/inject.js` (IIFE) and `dist/solder.mjs` (shebang, executable).

- [x] Tests: replies matched by id, split chunks reassembled, error reply rejects, pipe end rejects pending calls. Fail, implement, pass.
- [x] `npm run typecheck && npm test && npm run build`, all clean.
- [x] `node scripts/smoke.ts` with isolated XDG directories: no errors, no unmatched patches on the login page, "soldered" in the title bar screenshot, settings override returns a Solder tab, Solder tab renders into a detached container.
- [x] Run `dist/solder.mjs` against the already-running Fluxer and confirm the message and exit code.
