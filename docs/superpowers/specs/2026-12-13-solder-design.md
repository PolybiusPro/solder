# Solder - design

Status: approved 2026-12-13.

## Intent

A Vencord-style client mod for Fluxer: patch the running client, toggle
plugins from inside the app.

Assumption (not stated by the user): it is for the user's own use first, on
their Linux machine, and may be published later.

## Goals for the first version

- Hook Fluxer's rspack runtime before any app module runs.
- Find modules by source path and original export name, using Fluxer's own
  `module-map.json`.
- Patch module factory source, plus helpers to wrap exports.
- Plugin API with start, stop, enable and disable. Settings persist.
- A Solder page inside Fluxer's settings with a toggle per plugin.
- One small demo plugin that changes something visible.
- A broken patch or plugin is logged and skipped. Fluxer still loads.

## Non-goals

- Porting Vencord's plugins.
- Loading third-party plugin code at runtime. Plugins ship with Solder.
- Self-hosted instances, Windows, macOS, mobile, Fluxer canary and Firefox.

## Anti-goals

- Anything Fluxer's community guidelines forbid: spam, bulk scraping, getting
  around bans, rate limits or moderation.
- Reading, storing or sending the account token.
- Sending any data anywhere.

## Approaches

**A. Fork Vencord and strip Discord out.** Gets its patcher, plugin system,
settings and injectors at once. Discord assumptions run through all of it, and
merging upstream later would be painful.

**B. New repo that borrows Vencord's patcher.** Small and built around Fluxer.
We write the plugin API, settings page and injectors ourselves.

**Picked: B** (user's choice). The patcher is the most valuable part of
Vencord, and B takes it without the rest.

Extending Reflux was dropped: its README shows gateway interception, not
patching of the app's code.

## What the code shows today

Checked 2026-12-13. Nothing has been injected or run yet.

- The web client is React and MobX, built with rspack, minified, with
  deterministic module ids. The chunk global is `rspackChunkfluxer_app`.
- Each build ships `module-map.json`: chunk loading global, about 8,800
  modules with ids, and export maps (original name -> minified name) for about
  3,000. Some modules are concatenated into others (`concatenatedInto`), so a
  patch for those applies to the containing module.
- Web and desktop are separate builds with different module sets. Ids and
  minified names can change on every build.
- Desktop (installed from the CachyOS `fluxer` package) loads its UI from
  `~/.config/fluxer/modules/store/fluxer_renderer/<sha256>/`, with the hash
  listed in `modules/state.json`. It updates separately from the package.
- Both targets send a CSP without `unsafe-eval`. Vencord's patcher evals
  patched factory source, so CSP has to be relaxed.
- The web app has a service worker that serves a cached app shell to signed-in
  users, with the cached CSP headers.

## Design

### Core (shared by every target)

- **Hook:** adapted from Vencord's `src/webpack/patchWebpack.ts`, which traps
  the `Function.prototype.m` setter. Its checks assume Discord: a public path
  of `/assets/`, script URLs containing `/assets/`, and Discord's chunk
  layout. Fluxer serves from another origin, so these need changing.
- **Module map:** load the map belonging to the running build, and confirm the
  version against `version.json`. If they disagree, disable patches and say so.
- **Finder:** `find(sourcePath, exportName)`. No minified names in plugin code.
- **Patches:** target a source path, then match and replace in the factory
  source. A patch that matches nothing is reported, not fatal.
- **Plugins:** name, description, patches, start, stop. Toggles that need a
  source patch take effect after a reload.

### Target 1: desktop

Desktop comes first because it is installed and in use here, has no service
worker, and keeps the module map on disk next to the code.

A `solder` launcher starts Fluxer with `--remote-debugging-pipe`, then uses the
DevTools protocol to bypass CSP and run the core before any page script.
Nothing under `/usr/lib/fluxer` is modified, no root is needed, and package
updates do not undo it. A pipe is used, not a port, so other local processes
cannot drive the logged-in account.

Unproven: that Fluxer honours the switch and tolerates the attached protocol.
If it does not, fall back to Vencord's method, a stub `app.asar` that loads
Solder and then the real app. That needs root and is redone after each package
update.

If Fluxer is already running (including from autostart), the launcher says so
instead of silently doing nothing.

### Target 2: browser

After desktop works. A Manifest V3 extension for Brave: a main-world script at
`document_start`, and a `declarativeNetRequest` rule that adds `unsafe-eval`
to the current policy. The service worker cache is the main risk and gets its
own test before this target is built.

### Security cost

Running Solder weakens Fluxer's CSP, which is a defence against injected
script. Keep the change as narrow as each mechanism allows. The desktop
`Page.setBypassCSP` route disables the whole policy for that window; try to
narrow it to adding `unsafe-eval` during the first spike.

## Spike results (2026-12-13)

The launcher route works, so the `app.asar` stub is not needed. CSP could not
be narrowed: DevTools does not intercept the `fluxer-app:` scheme, so the whole
policy is off for Fluxer's window while Solder runs. The module map loads
synchronously from inside the page.

## Desktop loader changed (2026-12-13)

The user chose to patch the install, as Vencord's installer does, in place of
the launcher. `app.asar` becomes `_app.asar` and a stub file takes its place; it
loads Solder from the repo and then Fluxer. Electron's asar integrity fuses are
off in this build. Running inside the main process, Solder wraps the
`fluxer-app:` protocol handler and adds only `'unsafe-eval'` to `script-src`,
which replaces the full policy bypass noted above. Needs root once, and again
after each package update.

## Order of work

1. **Throwaway spike, desktop:** launch, hook, patch one visible string. This
   decides launcher vs `app.asar` stub. Stop and rethink if neither works.
2. Core: hook, module map, finder, patcher, plugin manager, with tests against
   a saved copy of a real build.
3. Settings page and demo plugin.
4. Browser target.

## Constraints and tooling

- TypeScript, pnpm, esbuild.
- GPL-3.0-or-later, keeping Vencord's copyright notices on borrowed files.
- Repo at `$CODE/solder`.

## Left to the builder

File layout, settings storage, the demo plugin's exact change, test framework,
and how the launcher gets the core and module map into the page.

## Open question

Which plugin do you want first, after the demo?
