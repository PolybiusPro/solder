// SPDX-License-Identifier: GPL-3.0-or-later
// Draws the installer's window with the controls that come with Windows, through a hidden
// PowerShell. The two talk in lines of JSON over a pipe, and each ends when the other does.

import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import type { Click, InstallerWindow, View } from "./installerWindow.ts";
import { POWERSHELL, WINDOWS } from "./windows.ts";

const PIPES = "\\\\.\\pipe\\";
const PATIENCE_MS = 60_000;

// For Windows PowerShell 5.1. Single quotes only: double ones are lost on the way there.
export const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# Otherwise Windows stretches the window on a scaled display, which blurs it.
try {
    $native = Add-Type -Namespace Solder -Name Native -PassThru -MemberDefinition '[DllImport(~user32.dll~)] public static extern bool SetProcessDPIAware();'.Replace('~', [string][char]34)
    [void]$native::SetProcessDPIAware()
} catch {}
[Windows.Forms.Application]::EnableVisualStyles()
[Windows.Forms.Application]::SetCompatibleTextRenderingDefault($false)

$pipe = New-Object IO.Pipes.NamedPipeClientStream '.', $env:SOLDER_PIPE, 'InOut', 'Asynchronous'
$pipe.Connect(10000)
$utf8 = New-Object Text.UTF8Encoding $false
$reader = New-Object IO.StreamReader $pipe, $utf8
$writer = New-Object IO.StreamWriter $pipe, $utf8
$writer.AutoFlush = $true

$scale = [Drawing.Graphics]::FromHwnd([IntPtr]::Zero).DpiX / 96
function Place($control, $x, $y, $width, $height) {
    $control.SetBounds([int]($x * $scale), [int]($y * $scale), [int]($width * $scale), [int]($height * $scale))
    $form.Controls.Add($control)
}
$state = @{ busy = $false; gone = $false; setting = $false }

$form = New-Object Windows.Forms.Form
$form.Text = $env:SOLDER_TITLE
$form.Font = [Drawing.SystemFonts]::MessageBoxFont
$form.AutoScaleMode = 'None'
$form.ClientSize = New-Object Drawing.Size ([int](500 * $scale)), ([int](186 * $scale))
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false
$form.ShowIcon = $false
$form.StartPosition = 'CenterScreen'

$label = New-Object Windows.Forms.Label
$label.Text = 'Fluxer folder'
Place $label 16 14 300 18
$box = New-Object Windows.Forms.TextBox
$box.Name = 'folder'
Place $box 16 36 362 24
$browse = New-Object Windows.Forms.Button
$browse.Name = 'browse'
$browse.Text = 'Browse...'
Place $browse 388 35 96 26
$status = New-Object Windows.Forms.Label
$status.Name = 'status'
$status.UseMnemonic = $false
$status.AutoEllipsis = $true
Place $status 16 74 468 54
$remove = New-Object Windows.Forms.Button
$remove.Name = 'remove'
$remove.Text = 'Remove'
Place $remove 176 142 96 28
$install = New-Object Windows.Forms.Button
$install.Name = 'install'
$install.Text = 'Install'
Place $install 282 142 96 28
$close = New-Object Windows.Forms.Button
$close.Name = 'close'
$close.Text = 'Close'
Place $close 388 142 96 28
$form.AcceptButton = $install
$form.CancelButton = $close
$remove.Enabled = $false
$install.Enabled = $false

function Lock($busy) {
    $state.busy = $busy
    foreach ($control in $box, $browse, $close) { $control.Enabled = -not $busy }
    $form.UseWaitCursor = $busy
}
function Show-View($view) {
    $ended = $state.busy -and -not $view.busy
    Lock $view.busy
    if ($null -ne $view.folder) {
        $state.setting = $true
        $box.Text = $view.folder
        $state.setting = $false
    }
    $status.Text = $view.text
    $status.ForeColor = switch ($view.tone) { 'good' { [Drawing.Color]::DarkGreen } 'bad' { [Drawing.Color]::Firebrick } default { [Drawing.SystemColors]::ControlText } }
    $install.Text = $view.install
    $install.Enabled = $view.canInstall
    $remove.Enabled = $view.canRemove
    if ($ended) { [void]$close.Focus() }
}
function Send($type) {
    $typing.Stop()
    try { $writer.WriteLine((ConvertTo-Json @{ type = $type; folder = [string]$box.Text } -Compress)) } catch { $state.gone = $true; $form.Close() }
}
function Start-Work($type) {
    # At once, so that a double click is one.
    Lock $true
    $install.Enabled = $false
    $remove.Enabled = $false
    Send $type
}

$typing = New-Object Windows.Forms.Timer
$typing.Interval = 400
$typing.Add_Tick({ Send 'typed' })
$box.Add_TextChanged({ if (-not $state.setting) { $typing.Stop(); $typing.Start() } })
$install.Add_Click({ Start-Work 'install' })
$remove.Add_Click({ Start-Work 'remove' })
$close.Add_Click({ $form.Close() })
$browse.Add_Click({
    $dialog = New-Object Windows.Forms.OpenFileDialog
    $dialog.Title = 'Choose Fluxer.exe'
    $dialog.Filter = 'Fluxer|Fluxer.exe'
    if ([IO.Directory]::Exists($box.Text)) { $dialog.InitialDirectory = $box.Text }
    if ($dialog.ShowDialog($form) -eq 'OK') {
        $state.setting = $true
        $box.Text = $dialog.FileName
        $state.setting = $false
        Send 'browsed'
    }
})
$form.Add_FormClosing({ if ($state.busy -and -not $state.gone) { $_.Cancel = $true } })

$listen = New-Object Windows.Forms.Timer
$listen.Interval = 50
$state.line = $reader.ReadLineAsync()
$listen.Add_Tick({
    while ($state.line.IsCompleted) {
        $line = if ($state.line.IsFaulted) { $null } else { $state.line.Result }
        if ($null -eq $line) {
            $listen.Stop()
            $state.gone = $true
            $form.Close()
            return
        }
        Show-View (ConvertFrom-Json $line)
        $state.line = $reader.ReadLineAsync()
    }
})
$listen.Start()

# This PowerShell was started hidden, which Windows applies to the first window it shows.
$first = New-Object Windows.Forms.Form
$first.ShowInTaskbar = $false
$first.Opacity = 0
$first.Show()
$first.Dispose()
# To the front, as the program that was clicked on is another one.
$form.Add_Shown({ $form.TopMost = $true; $form.Activate(); $form.TopMost = $false })
[Windows.Forms.Application]::Run($form)
$pipe.Dispose()
`;

export interface HostedWindow extends InstallerWindow {
    close(): void;
}

/** Resolves once the window is connected, and rejects if it never is. */
export async function openWindow(title: string, start = (path: string) => powershell(title, path)): Promise<HostedWindow> {
    const name = `solder-${randomUUID()}`;
    const path = WINDOWS ? PIPES + name : join(tmpdir(), name);
    const server = createServer();
    await new Promise<void>((done, fail) => server.once("error", fail).listen(path, done));

    let timer: NodeJS.Timeout | undefined;
    let complaint = "";
    let socket: Socket;
    try {
        const child = start(path);
        child.stderr?.on("data", (text: Buffer) => (complaint += text));
        socket = await new Promise<Socket>((done, fail) => {
            server.once("connection", done);
            child.once("error", fail);
            // Not "exit", as what it complained of may come later.
            child.once("close", code => fail(new Error(`The window ended with code ${code}. ${complaint}`.trim())));
            timer = setTimeout(() => {
                child.kill();
                fail(new Error("The window did not open in time."));
            }, PATIENCE_MS);
        });
    } finally {
        clearTimeout(timer);
        server.close();
    }

    const clicks: Click[] = [];
    let closed = false;
    let wake = () => {};
    // The window may end at any moment, which "close" tells.
    socket.on("error", () => {});
    const lines = createInterface({ input: socket });
    lines.on("line", line => {
        clicks.push(JSON.parse(line));
        wake();
    });
    lines.on("close", () => {
        closed = true;
        wake();
    });

    return {
        show(view: View) {
            if (!closed && socket.writable) socket.write(`${JSON.stringify(view)}\n`);
        },
        async next() {
            while (!clicks.length && !closed) await new Promise<void>(done => (wake = done));
            return clicks.shift();
        },
        close: () => void socket.end(),
    };
}

function powershell(title: string, path: string): ChildProcess {
    return spawn(POWERSHELL, ["-NoProfile", "-Sta", "-Command", SCRIPT], {
        env: { ...process.env, SOLDER_PIPE: path.slice(PIPES.length), SOLDER_TITLE: title },
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
    });
}
