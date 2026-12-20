# Windows Installer Window Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `SolderInstaller.exe` opens a window that finds Fluxer, lets you choose another folder, and installs, updates or removes Solder.

**Architecture:** A hidden PowerShell draws a WinForms window and reports clicks. The installer, still Node as a single executable, decides everything and tells it what to show, in lines of JSON over a named pipe. The exe is marked as a windowed program, so no terminal appears.

**Tech Stack:** TypeScript on Node 24, Windows PowerShell 5.1 with WinForms, resedit, `node --test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-windows-installer-window-design.md`

## Global Constraints

- The script must run in Windows PowerShell 5.1. Single quotes only: double ones are lost on the way to PowerShell.
- Nothing is closed or changed before a click on Install or Remove.
- The window cannot be closed while Fluxer's files are being changed.
- `status`, `install` and `uninstall` with an optional folder keep working without a window, and still refuse while Fluxer runs.
- Same source conventions as the updater plan. Work on the branch `updater`. Do not push without asking.

## Review Focus

1. The folder is edited and Enter pressed at once: what is typed is what gets installed to, not the folder before it (Task 2).
2. A path is pasted with quotes around it, as Explorer's "Copy as path" gives it (Task 1).
3. Fluxer is opened after the window was: it is still closed first and opened again (Task 2).
4. Windows refuses to let the folder be changed: the window says so and stays usable (Task 2).
5. The window is ended from outside while installing: the installation is finished, and Fluxer opened again (Task 2).

---

### Task 1: Finding and checking a Fluxer folder

**Files:** Modify `src/desktop/windows.ts`. Test: `tests/windowsFluxer.test.ts`.

**Interfaces - Produces:**
- `fluxerFolder(path: string): string | undefined`, the app folder meant by a typed path
- `findWindowsFluxer(usual?: string, ask?: () => Promise<string>): Promise<string | undefined>`

- [ ] **Step 1: Failing tests**
  - `Fluxer.exe, its folder and the folder above current all name it`, also with quotes and spaces around, and with a slash at the end
  - `anything else does not`: empty, a relative path, a folder without `Fluxer.exe`, one without `resources/app.asar`, a missing one
  - `the usual folder is taken without asking Windows`
  - `otherwise a running Fluxer, then an installed one`: `ask` gives lines of paths, the first that holds Fluxer wins, blank and stale ones are passed over
  - `without any it finds nothing`, also when `ask` rejects
- [ ] **Step 2:** Run, expect FAIL on the missing exports.
- [ ] **Step 3: Implement.** The PowerShell query prints the paths of processes named `Fluxer`, then `InstallLocation` of the entries in `HKCU` and `HKLM` `...\Uninstall\*` whose `DisplayName` is `Fluxer`.
- [ ] **Step 4:** `pnpm test && pnpm typecheck` pass. Commit: `Find Fluxer on Windows wherever it is`

### Task 2: What the window does

**Files:** Modify `src/desktop/setup.ts`. Create `src/desktop/installerWindow.ts`. Test: `tests/installer.test.ts`, `tests/installerWindow.test.ts`.

**Interfaces - Produces:**

```ts
// setup.ts. Machine loses ask().
export type Change = "install" | "uninstall";
/** Closes Fluxer if it is open, makes the change and opens it again. Resolves to what to say. */
export function change(machine: Machine, what: Change): Promise<string>;
/** For the command line. */
export function setup(machine: Machine, command: string): Promise<void>;

// installerWindow.ts
export interface View {
    /** Put in the folder box. Left as it is if missing. */
    folder?: string;
    text: string;
    tone: "plain" | "good" | "bad";
    /** What the Install button reads. */
    install: "Install" | "Update";
    canInstall: boolean;
    canRemove: boolean;
    /** Nothing can be clicked, and the window not closed. */
    busy: boolean;
}
/** folder is what the box holds. */
export type Click = { type: "typed" | "browsed" | "install" | "remove"; folder: string };
export interface InstallerWindow {
    show(view: View): void;
    /** The next click, or undefined once the window is closed. */
    next(): Promise<Click | undefined>;
}
export interface Tools {
    find(): Promise<string | undefined>;
    folder(path: string): string | undefined;
    machine(dir: string, say: (text: string) => void): Machine;
}
export function runWindow(window: InstallerWindow, tools: Tools): Promise<void>;
```

- [ ] **Step 1: Failing tests.** In `installer.test.ts` the tests that answered the question call `change` instead; `a command is carried out without asking` stays. In `installerWindow.test.ts`, with a scripted window and real temporary folders:
  - `it opens on the Fluxer it found, ready to install`
  - `an installed Solder can be updated or removed`
  - `without Fluxer it asks for it, and browsing to it makes it ready`, with the box set to the app folder
  - `a typed folder is checked but the box is left alone`
  - `what is in the box when clicking is what is used`
  - `an open Fluxer is announced before the click, and nothing is closed until then`
  - `a Fluxer opened since is closed and opened again all the same`
  - `while it works nothing can be clicked, and after that it says how it went`
  - `a failure is shown and can be tried again`; `EPERM` reads `Windows does not allow changing <dir>.`
  - `closing the window ends it, but not halfway through an installation`
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** `pnpm test && pnpm typecheck` pass. Commit: `Let a window drive the Windows installer`

### Task 3: The window itself

**Files:** Create `src/desktop/windowHost.ts`. Modify `src/desktop/installer.ts`, `scripts/installer.ts`. Test: `tests/windowHost.test.ts`.

**Interfaces - Consumes:** `View`, `Click`, `InstallerWindow`. **Produces:** `openWindow(title: string, start?: (pipe: string) => ChildProcess): Promise<InstallerWindow & { close(): void }>`

- [ ] **Step 1: Failing tests**, with a small Node program in place of PowerShell and a socket path off Windows:
  - `views go to the window and clicks come back`, with text beyond ASCII and several lines at once
  - `a window that goes away counts as closed`
  - `a window that never opens is an error`: the program exits at once; a missing program
  - `the script holds no double quotes`
- [ ] **Step 2:** Run, expect FAIL. **Step 3:** Implement host and script.
- [ ] **Step 4:** In `installer.ts`, no command opens the window, any command goes to `setup`. In `scripts/installer.ts`, put `SOLDER_VERSION` in, and set `exe.newHeader.optionalHeader.subsystem = 2`.
- [ ] **Step 5:** `pnpm test && pnpm typecheck` pass, and the exe built in a scratch copy is a windowed program by `file`. Commit: `Open a window from SolderInstaller.exe`

### Task 4: Check it on Windows, and the README

**Files:** Create `scripts/windowCheck.ps1`. Modify `.github/workflows/release.yml`, `README.md`.

- [ ] **Step 1:** `windowCheck.ps1` makes a stand-in Fluxer in the usual folder, starts the exe and drives the window with UI Automation: the status line, Install, `status` from the command line, Remove, Close. It fails if a terminal window shows or the process stays, and saves pictures.
- [ ] **Step 2:** Run it in the `start` job on Windows, and keep the pictures as an artifact also when it fails.
- [ ] **Step 3:** README: the window finds Fluxer or lets you choose it; commands need their output redirected.
- [ ] **Step 4:** Commit: `Click through the installer window on Windows before a release`
- [ ] **Step 5:** Ask the user before pushing the branch, then run the workflow on it by hand and look at the pictures.
