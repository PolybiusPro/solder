# Solder

A client mod for [Fluxer](https://fluxer.app) on Linux and Windows. Not affiliated with Fluxer.

## Use

Needs Node 24, pnpm and the Fluxer desktop app. It is looked for in `/usr/lib/fluxer`
or, on Windows, `%LOCALAPPDATA%\fluxer_desktop\current`.

    pnpm install
    pnpm build

Quit Fluxer from the tray, then patch the install:

    sudo "$(command -v node)" dist/solder.mjs install

On Windows, where this needs no administrator rights:

    node dist/solder.mjs install

Start Fluxer as usual. Turn plugins on and off under **Settings -> Solder**.
`status` says whether the install is patched and `uninstall` puts it back. Each
takes a Fluxer folder as a last argument.

## Plugins

Settings -> Solder has a card for each one, with search, a filter and, where there
is something to set, a config window.

| Plugin | What it does | Starts |
|---|---|---|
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
| AnimatedRoleIcons | Animated images and emoji as role icons, on self-hosted servers changed to accept them | off |
| Demo | Writes "soldered" in the title bar | off |

## Know this first

- `install` renames Fluxer's `app.asar` to `_app.asar` and writes a small one
  that loads Solder first. On Linux a Fluxer package update overwrites it, so run
  `install` again afterwards. On Windows, where Fluxer updates itself, Solder puts
  itself back. Running Fluxer's setup again does remove it.
- The patched Fluxer loads Solder from this folder. If the folder is missing,
  Fluxer starts without it.
- Solder adds `'unsafe-eval'` to Fluxer's Content Security Policy. That policy
  is a defence against injected script.
- GameActivity finds Steam games, also under Proton, and Minecraft. Name any
  others in its settings. Everyone who can see your custom status sees the game,
  and the game list never leaves your machine. After a crash the status can linger
  for up to 15 minutes if you are also signed in elsewhere.
- With IdleFix a film or a video call counts as activity, as it does for the screen
  saver. On Windows only the mouse and keyboard count. Where the desktop gives no
  idle time, Fluxer's own reading is used.
- Plugins run with full access to your account, so they only ship with Solder.
- After changing Solder, `pnpm build` and restart Fluxer. No reinstall needed.

## Writing a plugin

Add a file under `src/plugins/` that returns a `Plugin` (see `src/core/types.ts`)
and list it in `src/plugins/index.ts`. Modules are named by their source path in
Fluxer's `module-map.json`. `overrides` replaces an export by its original name;
`patches` edits a module's minified source.

## Develop

    pnpm test
    pnpm typecheck
    pnpm build && pnpm smoke

`pnpm smoke` opens a patched copy of Fluxer with a throwaway profile:

    cp -a /usr/lib/fluxer /tmp/fluxer-copy
    node dist/solder.mjs install /tmp/fluxer-copy
    SOLDER_SMOKE_COMMAND=/tmp/fluxer-copy/fluxer pnpm smoke

`pnpm build:installer` makes `dist/SolderInstaller.exe`, on Linux too. It needs nothing
on the Windows machine but Fluxer: double-click it to install Solder, and again to
update or remove it. It carries a copy of Node, downloaded from nodejs.org on the first
build, which is why it is 94 MB. It is not signed, so Windows may warn about it. It
keeps Solder's files in `%LOCALAPPDATA%\solder`.

Set `SOLDER_SMOKE_MODULES=~/.config/fluxer/modules` to test the UI build you use. On
Windows copy `%LOCALAPPDATA%\fluxer_desktop`, point `SOLDER_SMOKE_COMMAND` at
`current\Fluxer.exe` in the copy, and find the UI build in `%APPDATA%\fluxer\modules`.

## License

GPL-3.0-or-later. The runtime hook is adapted from
[Vencord](https://github.com/Vendicated/Vencord), Copyright (c) Vendicated and contributors.
