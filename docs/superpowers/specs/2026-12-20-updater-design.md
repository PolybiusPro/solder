# Solder updater - design

Status: built, and tried on Linux and Windows 11. Not yet tried: the password box.

## Intent

Solder finds new releases by itself and prompts for them the way Discord does: the
update is already downloaded, a button appears, and clicking it restarts Fluxer on
the new version. Nobody has to run the installer again for an ordinary release.

This replaces the non-goal "Solder updating itself" in the installer design.

## Goals

- Nothing restarts or interrupts by itself, least of all during a call.
- No large download, no terminal, and a password only when root's patcher changes.
- An ignored button does no harm: the update goes in when Fluxer is next closed.

## Non-goals

- Updating Fluxer, or downgrading Solder.
- Release channels, changelogs and rolling back.
- Signed releases. The updater trusts the GitHub account, as the install command
  does. Checksums catch a damaged download, not a hijacked account.

## Approaches

1. **Solder swaps its own files**, about 110 KB, attached to each release. Quick and
   needs no root. Cannot change the patcher that root owns on Linux.
2. **Download and run the installer.** Covers everything, but is 45-90 MB each time,
   needs Fluxer closed first, and asks for a password on Linux.
3. **Only link to the release.** The least work, but not an automatic update.

**Picked: 1.** For the patcher, three ways were considered:

- **A password popup** on the rare release that changes it. Simple, and the user
  approves each change made as root.
- **A signed patcher** that the root service installs by itself. Fully automatic, but
  needs a private key to be kept and used.
- **The root service trusting GitHub's checksums.** Automatic without a key, but
  whoever takes over the GitHub account gets root on every Linux machine.

**Picked: the popup** (user's choice).

## Design

### What is seen

A button in the channel header, beside Fluxer's own update icon:

    # general              [Restart to update Solder]  [inbox]  [search]

- Clicking it calls Fluxer's own `relaunchDesktopApp`.
- On Linux, if root's patcher has to change too, the desktop's password box comes up
  first. Fluxer restarts once that is done. If it is dismissed, nothing happens and
  the button stays.
- Settings -> Solder gains a line with the version in use and a "Check now" button,
  which is also where a failed check is reported. Automatic checks fail silently. When
  an update waits, that button becomes "Restart to update", so there is still a way
  in if a Fluxer release moves the channel header.

`Updater` is a plugin like the others, on by default. Turned off, nothing contacts
GitHub, apart from "Check now".

### Checking

In Fluxer's main process, asked for by the page through `/solder/update`, as games
and idle time are. At startup and every 6 hours it reads
`api.github.com/repos/PolybiusPro/solder/releases/latest`, which leaves out drafts
and prereleases, and compares the tag with its own version, built in from
`package.json`. Only a higher version counts.

### Downloading and applying

- Downloads `main.mjs`, `preload.cjs` and `solder.mjs` into a folder inside Solder's
  own. Each must match the SHA-256 that the API gives for it, otherwise all are
  thrown away until the next check.
- They replace the files in use as Fluxer quits. Not sooner, as Fluxer reads
  `preload.cjs` again on every reload and would mix two versions. If Fluxer is
  killed, they wait for the next time it quits. Fluxer's own restart skips Electron's
  `before-quit` and `will-quit`, so this hangs off `quit`.
- Opening Fluxer while it runs starts a second one that quits at once. That one leaves
  the update alone.
- The checksums are kept with the waiting files and checked again before they are used.
- Running an installer throws away an update that is waiting, which may be older.
- A clone, where Solder runs from `dist/`, never updates itself.

### Root's patcher, on Linux

- Solder's own `solder.mjs`, the waiting one if there is one, is compared with
  `/usr/local/lib/solder/solder.mjs`. The Linux installer now leaves one there too. If
  they differ, the click runs `pkexec install` to copy the new one over it. Root runs
  that one system command and nothing of Solder's. Fluxer may stay open meanwhile.
- The other files do not wait for it. If Fluxer is closed without a click they go in
  as usual, and the button stays until the patcher is done too. So each release must
  work with the patchers before it.
- Without that folder (no systemd, or a Fluxer folder the user owns) there is nothing
  to update and no popup.
- Without pkexec, or a desktop to show its box, a toast gives the install command.

### Releases

The workflow also attaches `main.mjs`, `preload.cjs` and `solder.mjs`. The version
is not built into `solder.mjs`, or every release would look like a new patcher.

## Known limits

- 1.0.0 and 1.1.0 have no updater, so they need the installer once more.
- A release whose `main.mjs` fails to load also loses its updater. Fluxer still
  starts, but the fix has to come from the installer.
- The patched `app.asar` and the systemd units are not rewritten by an update. A
  release that changes those needs the installer.

## Testing

- Unit tests with a fake GitHub and temporary folders: newer, same and older
  versions, a bad checksum, being offline, a changed patcher, a clone, and the swap.
- The button in a copy of Fluxer with `pnpm smoke`.
- An update from one built version to the next, against a local server.
- The real path is only proven by the first release after the one that adds this.

## Left to the builder

Names, the layout of the waiting files, the icon, and the exact wording.
