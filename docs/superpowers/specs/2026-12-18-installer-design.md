# Solder installer - design

Status: built, with the changes listed at the end.

## Intent

Anyone with Fluxer on Linux can install Solder with one curled command, as with
Vencord. They should not need Node, pnpm or a clone. Solder stays installed when
Fluxer updates, also as with Vencord.

    curl -fsSL https://raw.githubusercontent.com/PolybiusPro/solder/main/install.sh | bash
    curl -fsSL https://raw.githubusercontent.com/PolybiusPro/solder/main/install.sh | bash -s -- uninstall

## Approaches

1. **Script plus prebuilt tarball**, patching with Fluxer's own Node. Smallest
   download, but relies on Fluxer's Electron still allowing that.
2. **Clone and build on the user's machine.** No releases, but needs git, Node 24
   and pnpm.
3. **Standalone installer binary**, fetched by a small script, as Vencord does.
   Depends on nothing in Fluxer, at the cost of a binary to build and release.

**Picked: 3** (user's choice).

## How the binary is made (builder's call)

Bundle the existing TypeScript patcher with Node as a single executable (Node
SEA). There is one patcher, in one language, covered by the tests it already has.

The cost is size: Node 24 is about 45 MB gzipped and 122 MB unpacked. The binary
is deleted after it runs; re-patching does not need it (see below). Rewriting the
patcher in Rust or Go would bring that down to a few MB, but leaves two patchers
to keep in step, or makes contributors install a second toolchain. `install.sh`
would not change if we switched later.

Not yet proven: that the bundled binary builds and runs. That is the first step.

## Design

### `install.sh`

Picks x64 or arm64, downloads that binary from the latest GitHub release to a
temporary file in `$HOME` (some systems mount `/tmp` noexec), runs it with any
arguments given, and deletes it. Needs bash, curl and gzip. The whole script is
one function called on the last line, so a cut-off download runs nothing.

### The installer

`install` (the default), `uninstall` or `status`, each with an optional Fluxer
folder.

- **Finds Fluxer** by following the `fluxer` command to its real folder, then
  trying `/opt/Fluxer` (deb, rpm), `/opt/fluxer` (Fluxer's pacman package),
  `/opt/fluxer-bin` (AUR) and `/usr/lib/fluxer` (CachyOS).
- **Stops if Fluxer is running**, as the current command does.
- **Writes `main.mjs` and `preload.cjs`**, which it carries inside itself, to
  `~/.local/share/solder`, or under `$XDG_DATA_HOME` if set.
- **Asks for root only to patch**, through the first of sudo, doas, run0 or
  pkexec, and only if Fluxer's folder is not writable. Downloading and writing
  Solder's files happen as the user. Starting the installer as root is refused,
  as the files would land in root's home.
- **Sets up re-patching** in the same root step.
- **Uninstall** stops re-patching, restores Fluxer, then removes Solder's files.

Running the command again updates Solder.

The current `solder.mjs` command stays for working from a clone. Both use the
same patching code.

### Patching again after a Fluxer update

Vencord does this from inside Discord, which updates itself in a folder the user
owns. Fluxer is updated by the package manager, as root, so Solder cannot do it
from inside Fluxer. A systemd unit does it instead:

- `solder-repatch.path` watches Fluxer's `app.asar` and starts
  `solder-repatch.service` when it changes. The service also runs at boot, for
  updates installed during a restart.
- The service does nothing if Fluxer is already patched or gone. It waits until
  the package manager has finished writing. If Fluxer is running it tries again
  every few seconds until Fluxer is closed.
- It runs `solder.mjs` (5 KB) with Fluxer's own Node, so the large binary is not
  kept. This works with Fluxer's current build. If a later one blocks it, only
  automatic re-patching stops; running the install command still works.
- `solder.mjs` is copied to `/usr/local/lib/solder`, owned by root. The service
  never runs a file the user can change, which would let any program of theirs
  become root.

If Fluxer is opened right after an update, it runs without Solder until it is
closed for a few seconds and opened again. Without systemd, the installer says that the command has
to be run again after each Fluxer update.

Considered instead: package manager hooks, which need a separate one for each of
pacman, apt and dnf.

`solder.mjs` needs two changes: its "Fluxer is running" check must ignore its own
process, and it must accept the location of Solder's files.

### Releases

A GitHub Actions workflow runs on `v*` tags. It tests, type-checks, builds the x64
and arm64 binaries on matching runners, and attaches them to a release. It fails
if the tag does not match the version in `package.json`.

### README

The one-line install comes first. Building from a clone moves under Develop.

## Testing

- Unit tests on fake folders: finding Fluxer, writing the files, uninstalling.
- The built binary installs to and uninstalls from a copy of Fluxer, with a
  temporary home folder.
- Re-patching: replace `app.asar` in the copy with a stock one, as an update does,
  and see it patched again, including while Fluxer is open. Needs root here.
- `install.sh` against a local server in place of GitHub.
- The workflow and the real URL can only be tested after a tag is pushed.

## Non-goals

- Flatpak (its sandbox cannot read Solder's folder) and AppImage (read-only). The
  installer says so when it finds the Flatpak.
- Fluxer Canary.
- Solder updating itself. New versions come from running the command again.
  (Since replaced by the updater, see 2026-12-20-updater-design.md.)
- A menu or a graphical installer.

## Needs the user

- Make the repository public. Until then the command fails for everyone.
- Push the first `v*` tag.

## Changes when built

- Releases are made when `version` in `package.json` changes on `main`, not on tags.
- `install.sh` is also part of each release and fetched from there.
- All binaries are built on one runner, and started once on a matching one.
- The service is only set up if none but root can change Fluxer's program, as it is
  run as root.
- Windows has its own installer, `SolderInstaller.exe`, made the same way. Fluxer's
  updater there starts Solder's patcher itself, so it needs no service.
