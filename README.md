# Solder

A client mod for [Fluxer](https://fluxer.app) on Linux and Windows. Not affiliated with Fluxer.

## Use

Quit Fluxer from the tray first on Linux. The Windows installer closes it for you.

**Windows:** download [SolderInstaller.exe](https://github.com/PolybiusPro/solder/releases/latest/download/SolderInstaller.exe)
and double-click it. It finds Fluxer, or lets you choose where it is. Run it again to
remove Solder. It is not signed, so Windows may warn about it.

**Linux**, with Fluxer from a deb, rpm or pacman package:

    curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash

To remove it:

    curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash -s -- uninstall

Start Fluxer as usual. Turn plugins on and off under **Settings -> Solder**.

Solder downloads new versions by itself. A button at the top of the channel then
restarts Fluxer to use it, or it goes in the next time you quit Fluxer. On Linux an
update sometimes asks for your password. Versions 1.0.0 and 1.1.0 cannot do this yet,
so run the installer again to get past them.

## Plugins

Settings -> Solder has a card for each one, with search, a filter and, where there
is something to set, a config window.

| Plugin | What it does | Starts |
|---|---|---|
| Updater | Downloads new versions of Solder and offers a restart | on |
| CallTimer | Time spent in the current call | on |
| ShowUsernames | Username beside a nickname on messages | on |
| RelationshipNotifier | Says when a friend removes you, while Fluxer is open | on |
| BetterFolders | Open folders in their own column; one at a time, closing as you leave | on |
| ResizeMemberList | Drag the edge of the member list to resize it; double-click resets | on |
| IdleFix | Idle by what you do anywhere, not only in Fluxer; at once on lock, or after the minutes you set. For KDE on Wayland, and Windows | on |
| SilentTyping | Never sends the typing indicator | off |
| SilentSend | Sends every message without notifying | off |
| NoReplyPing | Replies start with the ping off | off |
| TextReplace | Swaps words or phrases in what you send | off |
| Unindent | Trims the indent of code blocks you send | off |
| SendTimestamps | `{time:18:30}` and `{in:1h30m}` become timestamps | off |
| AnonymiseFileNames | Random names for uploads | off |
| MessageLogger | Keeps others' deleted messages and old edits, in memory only | off |
| ViewRaw | Copy a message's markdown or JSON | off |
| HideAttachments | Hide one message's attachments and embeds | off |
| JumpToTop | Jump to a channel's first message | off |
| ServerInfo | Owner, age, members and ID of a server | off |
| ServerCopy | Copies a server\'s channels and roles to create it again | on |
| RevealAllSpoilers | Ctrl-click opens every spoiler in a message | off |
| MessageClickActions | Backspace-click deletes your message, without asking | off |
| NoMiddleClickPaste | Middle click no longer pastes | off |
| NoTypingAnimation | Still typing dots | off |
| BlurMedia | Blurs chat media until hovered | off |
| ColoredNames | A colour per author | off |
| FriendsOnline | Online friend count on the home button | off |
| KeywordAlert | Alerts on words of your choice | off |
| VoiceNarrator | Reads out joins and leaves; needs `speech-dispatcher` on Linux | off |
| MuteNewServers | Quietens a server when you join it | off |
| GameActivity | The game you are playing as your custom status | off |
| GameActivityToggle | A button beside mute and deafen to show or hide that game | off |
| AnimatedRoleIcons | Animated images and emoji as role icons, on self-hosted servers changed to accept them | off |
| SolderedTitle | Writes "soldered" in the title bar | off |

## Know this first

- Installing renames Fluxer's `app.asar` to `_app.asar` and writes a small one that
  loads Solder first, from `~/.local/share/solder` or `%LOCALAPPDATA%\solder`. If
  that folder is missing, Fluxer starts without Solder.
- A Fluxer update removes Solder, which then puts itself back. On Linux the systemd
  service `solder-repatch` does that within seconds, or once Fluxer is closed if it
  was open. Without systemd, run the installer again after an update. On Windows,
  after running Fluxer's setup again you have to install Solder again too.
- Solder asks GitHub for a new version when Fluxer starts and every 6 hours. Turn off
  Updater to stop that. Settings -> Solder can still check when you ask it to.
- The Flatpak and AppImage of Fluxer cannot be patched.
- Solder adds `'unsafe-eval'` to Fluxer's Content Security Policy. That policy
  is a defence against injected script.
- GameActivity finds Steam games, also under Proton, Minecraft, and games from Heroic
  and itch. On Windows also those from Epic, GOG, Battle.net, Riot, Ubisoft, EA,
  Rockstar and Xbox, and any other that the Game Bar recognises. On Linux also those
  from Lutris, those added to Steam by hand, and those in the desktop's menu. Name
  any it misses in its settings. Everyone who can see your custom status sees the game,
  and the game list never leaves your machine. After a crash the status can linger
  for up to 15 minutes if you are also signed in elsewhere.
- With IdleFix a film or a video call counts as activity, as it does for the screen
  saver. On Windows only the mouse and keyboard count. Where the desktop gives no
  idle time, Fluxer's own reading is used.
- Plugins run with full access to your account, so they only ship with Solder.

## Writing a plugin

Add a file under `src/plugins/` that returns a `Plugin` (see `src/core/types.ts`)
and list it in `src/plugins/index.ts`. Modules are named by their source path in
Fluxer's `module-map.json`. `overrides` replaces an export by its original name;
`patches` edits a module's minified source.

## Develop

Needs Node 24 and pnpm. To run Fluxer with Solder from this folder, quit Fluxer, then:

    pnpm install
    pnpm build
    sudo "$(command -v node)" dist/solder.mjs install

On Windows, where this needs no administrator rights:

    node dist/solder.mjs install

After changing Solder, `pnpm build` and restart Fluxer. No reinstall needed, except after
a Fluxer update on Linux. `status` says whether Fluxer is patched and `uninstall` puts it
back. Each takes a Fluxer folder as a last argument. Solder in a clone does not update itself.

    pnpm test
    pnpm typecheck
    pnpm build && pnpm smoke

`pnpm smoke` opens a patched copy of Fluxer with a throwaway profile:

    cp -a /usr/lib/fluxer /tmp/fluxer-copy
    node dist/solder.mjs install /tmp/fluxer-copy
    SOLDER_SMOKE_COMMAND=/tmp/fluxer-copy/fluxer pnpm smoke

Set `SOLDER_SMOKE_MODULES=~/.config/fluxer/modules` to test the UI build you use. On
Windows copy `%LOCALAPPDATA%\fluxer_desktop`, point `SOLDER_SMOKE_COMMAND` at
`current\Fluxer.exe` in the copy, and find the UI build in `%APPDATA%\fluxer\modules`.

`pnpm build:installer` makes the installers for both systems, on either. The Windows one also
takes `status`, `install` or `uninstall`, and a Fluxer folder, but has no terminal to answer
in, so pipe its output somewhere. `scripts\windowCheck.ps1` clicks through its window. Each carries a
copy of Node, downloaded from nodejs.org on the first build, which is most of its size.

To release, change `version` in `package.json` and push it to `main`. GitHub Actions
tests, builds the installers and publishes them. Solder updates itself to it, except for
the stub in `app.asar` and the systemd units: after changing those, say in the release
notes that the installer has to be run again.

## License

GPL-3.0-or-later. The runtime hook is adapted from
[Vencord](https://github.com/Vendicated/Vencord), Copyright (c) Vendicated and contributors.
