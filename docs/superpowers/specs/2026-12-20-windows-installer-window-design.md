# A window for the Windows installer - design

Status: approved, to be built.

## Intent

`SolderInstaller.exe` opens a window instead of a terminal. It finds Fluxer by
itself and lets you choose the folder when it cannot, or when it is wrong.

## Goals

- No terminal window at any point, not even for a moment.
- One click from opening it to having Solder, when Fluxer is where it usually is.
- A copy of Fluxer anywhere on the disk can be chosen.

## Non-goals

- A window on Linux, where the installer stays one command.
- A smaller file. It stays at about 90 MB, but with the updater it is run once.
- Remembering a chosen folder for the next run, or signing the file.

## Approaches

1. **Windows' own controls (WinForms), drawn by a hidden PowerShell** that the
   installer starts. Keeps the tested install code and needs no new build tools. Takes
   a second or two to open, and some virus scanners are wary of PowerShell. The
   installer already needs PowerShell to see whether Fluxer runs.
2. **A small Rust program** that patches with Fluxer's own Node. Much smaller and opens
   at once, but adds a second language and rewrites how Fluxer is closed and waited for.
3. **A web page in its own window**, with Electron or WebView2. Looks like anything we
   want, for the largest download or one more thing that may be missing.

**Picked: 1** (user's choice).

## Design

### The window

    +- Solder 1.2.0 ------------------------------+
    | Fluxer                                      |
    | [C:\Users\me\...\current     ] [ Browse... ]|
    | Solder is not installed here.               |
    |                                             |
    |              [ Remove ] [ Install ] [Close] |
    +---------------------------------------------+

- The line under the folder says what was found: not Fluxer, Fluxer without Solder, or
  Fluxer with it. While working it says what is happening, and after that how it went.
- Install reads Update when Solder is there already. Remove can only be clicked then.
- If Fluxer is open, the line also says that it will be closed and opened again, so
  leave any call first. The click is the consent. Nothing is closed before it.
- The window cannot be closed while Fluxer's files are being changed.
- It wears the dark form of the Layan theme for KDE: its colours, its accent on the main
  button, and round window buttons whose signs show under the mouse (user's choice).
- It can be used with the keyboard alone: Enter installs, Escape closes.

### Finding Fluxer

In this order, taking the first that holds Fluxer:

1. `%LOCALAPPDATA%\fluxer_desktop\current`, as now
2. the folder of a Fluxer that is running
3. the install folder that Fluxer's entry in the list of installed apps names

If none does, the box is empty and the line asks for Fluxer.exe. Browse opens the
usual file window, looking for `Fluxer.exe`. A folder can also be typed or pasted.
`Fluxer.exe` itself, the folder it is in, and the folder above `current` all work.

### How it fits together

- The window only draws and reports clicks. It and the installer talk in lines of JSON
  over a named pipe, so everything that decides something stays in TypeScript and can be
  tested without Windows. (Not stdin, which PowerShell reads for itself.) If either
  ends, so does the other.
- `setup.ts` keeps how Fluxer is closed, waited for, patched and opened again. Its
  question in the terminal goes.
- The exe is marked as a windowed program, which is what keeps the terminal away.
- `status`, `install` and `uninstall` still work without a window, for scripts. Their
  output can then only be read when redirected.
- If PowerShell is blocked, a terminal opens after all, only to say so. Solder cannot
  be installed there in any case.

## To be proven first

- That the hidden PowerShell shows a window and no terminal when started from the exe.
- That the text is sharp on a scaled display, which PowerShell does not do by itself.

## Testing

- Unit tests with a stand-in for the window: finding and choosing folders, what each
  state shows, installing, removing, Fluxer open, failures, and closing at each point.
- On GitHub's Windows machines, run by hand on the branch: the exe opens, a script
  clicks through it, and a picture of the window is kept to look at.
- The user tries it once on a real Windows before the release.
