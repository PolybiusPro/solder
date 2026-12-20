<div align="center">

# Solder

**A client mod for [Fluxer](https://fluxer.app) on Linux and Windows.**

[![Latest release](https://img.shields.io/github/v/release/PolybiusPro/solder?style=flat-square)](https://github.com/PolybiusPro/solder/releases/latest)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue?style=flat-square)](LICENSE)
![Platforms: Linux and Windows](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-lightgrey?style=flat-square)

[Installation](#installation) |
[Plugins](#plugins) |
[How it works](#how-it-works) |
[Security and privacy](#security-and-privacy) |
[Development](#development)

</div>

Solder adds more than 30 optional plugins to the Fluxer desktop app, each with its own
switch in Fluxer's settings. It updates itself and can be removed at any time.

> [!NOTE]
> Solder is not affiliated with Fluxer.

## Installation

### Windows

1. Download [SolderInstaller.exe](https://github.com/PolybiusPro/solder/releases/latest/download/SolderInstaller.exe).
2. Double-click it. It closes Fluxer for you, and finds where Fluxer is or lets you choose.

The installer is not signed, so Windows may warn about it. To remove Solder, run the
installer again.

### Linux

Requires Fluxer from a deb, rpm or pacman package. The Flatpak and AppImage cannot be
patched.

Quit Fluxer from the tray, then run:

```sh
curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash
```

To remove Solder:

```sh
curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash -s -- uninstall
```

### Updates

Solder downloads new versions by itself. A button at the top of the channel then restarts
Fluxer to apply the update. Otherwise it is applied the next time you quit Fluxer. On Linux
an update sometimes asks for your password.

> [!IMPORTANT]
> Versions 1.0.0 and 1.1.0 cannot update themselves. Run the installer again to move to a
> newer version.

## Plugins

Start Fluxer as usual and open **Settings -> Solder**. Each plugin has a card there, with
search, a filter and, where there is something to set, a config window.

### Messages

| Plugin | Description | Default |
|---|---|:---:|
| ShowUsernames | Shows the username beside a nickname on messages | On |
| HideAttachments | Hides one message's attachments and embeds | Off |
| JumpToTop | Jumps to a channel's first message | Off |
| KeywordAlert | Alerts you to words of your choice | Off |
| MessageClickActions | Backspace-click deletes your message, without asking | Off |
| MessageLogger | Keeps others' deleted messages and old edits, in memory only | Off |
| RevealAllSpoilers | Ctrl-click opens every spoiler in a message | Off |
| ViewRaw | Copies a message's markdown or JSON | Off |

### Writing and sending

| Plugin | Description | Default |
|---|---|:---:|
| AnonymiseFileNames | Gives uploads random names | Off |
| NoMiddleClickPaste | Stops a middle click from pasting | Off |
| NoReplyPing | Starts replies with the ping off | Off |
| SendTimestamps | Turns `{time:18:30}` and `{in:1h30m}` into timestamps | Off |
| SilentSend | Sends every message without notifying | Off |
| SilentTyping | Never sends the typing indicator | Off |
| TextReplace | Swaps words or phrases in what you send | Off |
| Unindent | Trims the indent of code blocks you send | Off |

### Calls, friends and status

| Plugin | Description | Default |
|---|---|:---:|
| CallTimer | Shows the time spent in the current call | On |
| [IdleFix](#idlefix) | Marks you idle by what you do anywhere, not only in Fluxer. For KDE on Wayland, and Windows | On |
| RelationshipNotifier | Tells you when a friend removes you, while Fluxer is open | On |
| StopStreaming | Adds a button beside the one that leaves the call, to stop your stream | On |
| FriendsOnline | Shows the online friend count on the home button | Off |
| [GameActivity](#gameactivity) | Shows the game you are playing as your custom status, with a button to hide it | Off |
| VoiceNarrator | Reads out joins and leaves. Needs `speech-dispatcher` on Linux | Off |

### Servers

| Plugin | Description | Default |
|---|---|:---:|
| BetterFolders | Shows open folders in their own column, one at a time, closing as you leave | On |
| ServerCopy | Copies a server's channels and roles to create it again | On |
| MuteNewServers | Quietens a server when you join it | Off |
| ServerInfo | Shows a server's owner, age, members and ID | Off |

### Appearance

| Plugin | Description | Default |
|---|---|:---:|
| ResizeMemberList | Drag the edge of the member list to resize it, double-click to reset | On |
| AnimatedRoleIcons | Allows animated images and emoji as role icons, on self-hosted servers changed to accept them | Off |
| BlurMedia | Blurs chat media until hovered | Off |
| ColoredNames | Gives each author their own colour | Off |
| NoTypingAnimation | Keeps the typing dots still | Off |
| SolderedTitle | Writes "soldered" in the title bar | Off |

### Solder

| Plugin | Description | Default |
|---|---|:---:|
| Updater | Downloads new versions of Solder and offers a restart | On |

### Plugin notes

#### GameActivity

The button beside mute and deafen shows or hides the game. It is there whether or not a game
is running, and can be left out in the settings.

Games are found from these sources. Any that it misses can be named in its settings.

| System | Sources |
|---|---|
| Both | Steam (including Proton), Minecraft, Heroic, itch |
| Windows | Epic, GOG, Battle.net, Riot, Ubisoft, EA, Rockstar, Xbox, and any other game that the Game Bar recognises |
| Linux | Lutris, games added to Steam by hand, and games in the desktop's menu |

Everyone who can see your custom status sees the game. The game list never leaves your
machine. After a crash the status can linger for up to 15 minutes if you are also signed in
elsewhere.

#### IdleFix

You become idle at once when the screen locks, or after the number of minutes you set. A
film or a video call counts as activity, as it does for the screen saver. On Windows only
the mouse and keyboard count. Where the desktop gives no idle time, Fluxer's own reading is
used.

## How it works

Installing renames Fluxer's `app.asar` to `_app.asar` and writes a small one in its place
that loads Solder first. Solder itself is kept in a separate folder. If that folder is
missing, Fluxer starts without Solder.

| System | Solder's folder |
|---|---|
| Linux | `~/.local/share/solder` |
| Windows | `%LOCALAPPDATA%\solder` |

A Fluxer update removes Solder, which then puts itself back:

- **Linux:** the systemd service `solder-repatch` does this within seconds, or once Fluxer
  is closed if it was open. Without systemd, run the installer again after an update.
- **Windows:** this is automatic, but after running Fluxer's own setup again you have to
  install Solder again too.

## Security and privacy

- **Content Security Policy:** Solder adds `'unsafe-eval'` to Fluxer's policy. That policy
  is a defence against injected script, so this weakens it.
- **Plugin access:** plugins run with full access to your account, so they only ship with
  Solder.
- **Network:** Solder asks GitHub for a new version when Fluxer starts and every 6 hours.
  Turn off the Updater plugin to stop that. **Settings -> Solder** can still check when you
  ask it to.

## Development

Requires Node 24 and pnpm.

### Run from source

Quit Fluxer, then build and install from the clone:

```sh
pnpm install
pnpm build
sudo "$(command -v node)" dist/solder.mjs install
```

On Windows the last step needs no administrator rights:

```powershell
node dist/solder.mjs install
```

After changing Solder, run `pnpm build` and restart Fluxer. There is no need to reinstall,
except after a Fluxer update on Linux. Solder in a clone does not update itself.

`dist/solder.mjs` takes these commands, each with a Fluxer folder as an optional last
argument:

| Command | Description |
|---|---|
| `status` | Says whether Fluxer is patched |
| `install` | Patches Fluxer |
| `uninstall` | Puts Fluxer back as it was |

### Write a plugin

1. Add a file under [src/plugins/](src/plugins/) that returns a `Plugin`, as defined in
   [src/core/types.ts](src/core/types.ts).
2. List it in [src/plugins/index.ts](src/plugins/index.ts).

Modules are named by their source path in Fluxer's `module-map.json`. A plugin can change
them in two ways:

- `overrides` replaces an export by its original name.
- `patches` edits a module's minified source.

### Test

```sh
pnpm test
pnpm typecheck
pnpm build && pnpm smoke
```

`pnpm smoke` opens a patched copy of Fluxer with a throwaway profile. To set one up on
Linux:

```sh
cp -a /usr/lib/fluxer /tmp/fluxer-copy
node dist/solder.mjs install /tmp/fluxer-copy
SOLDER_SMOKE_COMMAND=/tmp/fluxer-copy/fluxer pnpm smoke
```

On Windows, copy `%LOCALAPPDATA%\fluxer_desktop` and point `SOLDER_SMOKE_COMMAND` at
`current\Fluxer.exe` in the copy.

To test the UI build you use, set `SOLDER_SMOKE_MODULES` to its folder:

| System | UI build |
|---|---|
| Linux | `~/.config/fluxer/modules` |
| Windows | `%APPDATA%\fluxer\modules` |

### Build the installers

```sh
pnpm build:installer
```

This makes the installers for both systems, on either. Each carries a copy of Node, which is
most of its size and is downloaded from nodejs.org on the first build.

The Windows installer also takes `status`, `install` or `uninstall`, and a Fluxer folder. It
has no terminal to answer in, so pipe its output somewhere.
[scripts/windowCheck.ps1](scripts/windowCheck.ps1) clicks through its window.

### Release

Change `version` in [package.json](package.json) and push it to `main`. GitHub Actions then
runs the tests, builds the installers and publishes them.

Installed copies update themselves to the new version, except for the stub in `app.asar` and
the systemd units. After changing those, say in the release notes that the installer has to
be run again.

## License

[GPL-3.0-or-later](LICENSE). The runtime hook is adapted from
[Vencord](https://github.com/Vendicated/Vencord), Copyright (c) Vendicated and contributors.
