// SPDX-License-Identifier: GPL-3.0-or-later
// Draws the installer's window with the controls that come with Windows, through a hidden
// PowerShell, and in the colours of the Layan theme. The two talk in lines of JSON over a pipe, and each ends when the other does.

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
# The window also works without these, though blurred on a scaled display and with square corners.
try {
    $native = Add-Type -Namespace Solder -Name Native -PassThru -MemberDefinition '
        [DllImport(~user32.dll~)] public static extern bool SetProcessDPIAware();
        [DllImport(~dwmapi.dll~)] public static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    '.Replace('~', [string][char]34)
    [void]$native::SetProcessDPIAware()
} catch { $native = $null }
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
$state = @{ busy = $false; gone = $false; setting = $false; grip = $null }

# The Layan theme for KDE, in its dark form.
function Color($hex) { [Drawing.ColorTranslator]::FromHtml('#' + $hex) }
$theme = @{
    window = Color '31313A'; title = Color '36383E'; field = Color '25252D'; button = Color '44454B'; hover = Color '52535A'
    accent = Color '5657F5'; light = Color '6C6DF7'; dark = Color '4849D2'
    text = Color 'EAEAEA'; faint = Color 'A5A5AD'; off = Color '7C7C86'; good = Color '6FCF8E'; bad = Color 'FF7B7B'
    dot = Color '75767B'; shut = Color 'FF5555'
}
function Fill-Round($graphics, $color, $x, $y, $width, $height, $radius) {
    $size = 2 * $radius
    $path = New-Object Drawing.Drawing2D.GraphicsPath
    $path.AddArc($x, $y, $size, $size, 180, 90)
    $path.AddArc($x + $width - $size, $y, $size, $size, 270, 90)
    $path.AddArc($x + $width - $size, $y + $height - $size, $size, $size, 0, 90)
    $path.AddArc($x, $y + $height - $size, $size, $size, 90, 90)
    $path.CloseFigure()
    $brush = New-Object Drawing.SolidBrush $color
    $graphics.SmoothingMode = 'AntiAlias'
    $graphics.FillPath($brush, $path)
    $brush.Dispose()
    $path.Dispose()
}
# A lighter edge inside which the rest is filled, to show where the keyboard is.
function Fill-Control($graphics, $color, $edge, $size) {
    $line = [Math]::Max(1, [int](1.5 * $scale))
    Fill-Round $graphics $edge 0 0 ($size.Width - 1) ($size.Height - 1) (5 * $scale)
    Fill-Round $graphics $color $line $line ($size.Width - 1 - 2 * $line) ($size.Height - 1 - 2 * $line) (4 * $scale)
}
function Watch-Mouse($control) {
    $control.Tag = @{ over = $false; down = $false }
    $control.Add_MouseEnter({ $this.Tag.over = $true; $this.Invalidate() })
    $control.Add_MouseLeave({ $this.Tag.over = $false; $this.Invalidate() })
    $control.Add_MouseDown({ $this.Tag.down = $true; $this.Invalidate() })
    $control.Add_MouseUp({ $this.Tag.down = $false; $this.Invalidate() })
}
function New-Button($name, $x, $y) {
    $button = New-Object Windows.Forms.Button
    $button.Name = $name
    $button.FlatStyle = 'Flat'
    $button.FlatAppearance.BorderSize = 0
    $button.BackColor = $theme.window
    Watch-Mouse $button
    $button.Add_Paint({
        $main = $this.Name -eq 'install'
        $color = if (-not $this.Enabled) { $theme.title }
            elseif ($this.Tag.down) { $theme.dark }
            elseif ($this.Tag.over) { if ($main) { $theme.light } else { $theme.hover } }
            elseif ($main) { $theme.accent }
            else { $theme.button }
        $edge = if ($this.Focused) { if ($main) { $theme.text } else { $theme.accent } } else { $color }
        $_.Graphics.Clear($theme.window)
        Fill-Control $_.Graphics $color $edge $this.Size
        $ink = if (-not $this.Enabled) { $theme.off } elseif ($main) { [Drawing.Color]::White } else { $theme.text }
        [Windows.Forms.TextRenderer]::DrawText($_.Graphics, $this.Text, $this.Font, $this.ClientRectangle, $ink, [Windows.Forms.TextFormatFlags]'HorizontalCenter, VerticalCenter')
    })
    Place $button $x $y 96 30
    $button
}
# Layan's round window buttons, whose signs show when the mouse is over them.
function New-Dot($name, $x) {
    $dot = New-Object Windows.Forms.Panel
    $dot.Name = $name
    $dot.BackColor = $theme.title
    Watch-Mouse $dot
    $dot.Add_Paint({
        $shut = $this.Name -eq 'shut'
        $color = if ($this.Tag.down) { $theme.accent } elseif ($this.Tag.over -and $shut) { $theme.shut } else { $theme.dot }
        $side = $this.Width - 1
        Fill-Round $_.Graphics $color 0 0 $side $side ($side / 2)
        if ($this.Tag.over) {
            $pen = New-Object Drawing.Pen ([Drawing.Color]::White), (1.4 * $scale)
            $near = $side * 0.32
            $far = $side - $near
            if ($shut) { $_.Graphics.DrawLine($pen, $near, $near, $far, $far); $_.Graphics.DrawLine($pen, $near, $far, $far, $near) }
            else { $_.Graphics.DrawLine($pen, $near, $side / 2, $far, $side / 2) }
            $pen.Dispose()
        }
    })
    $dot.SetBounds([int]($x * $scale), [int](8 * $scale), [int](16 * $scale), [int](16 * $scale))
    $title.Controls.Add($dot)
    $dot
}

$form = New-Object Windows.Forms.Form
$form.Text = $env:SOLDER_TITLE
$form.Font = [Drawing.SystemFonts]::MessageBoxFont
$form.AutoScaleMode = 'None'
$form.ClientSize = New-Object Drawing.Size ([int](500 * $scale)), ([int](224 * $scale))
$form.FormBorderStyle = 'None'
$form.StartPosition = 'CenterScreen'
$form.BackColor = $theme.window
$form.ForeColor = $theme.text
$form.Add_HandleCreated({
    if (-not $native) { return }
    # Windows 11 rounds the corners and colours the edge. Earlier ones answer that they cannot.
    $round = 2
    $edge = 0x4B4544
    [void]$native::DwmSetWindowAttribute($form.Handle, 33, [ref]$round, 4)
    [void]$native::DwmSetWindowAttribute($form.Handle, 34, [ref]$edge, 4)
})

$title = New-Object Windows.Forms.Panel
$title.BackColor = $theme.title
Place $title 0 0 500 32
$title.Add_Paint({ [Windows.Forms.TextRenderer]::DrawText($_.Graphics, $form.Text, $form.Font, $title.ClientRectangle, $theme.text, [Windows.Forms.TextFormatFlags]'HorizontalCenter, VerticalCenter') })
$title.Add_MouseDown({ if ($_.Button -eq 'Left') { $state.grip = $_.Location } })
$title.Add_MouseUp({ $state.grip = $null })
$title.Add_MouseMove({ if ($state.grip) { $form.Location = New-Object Drawing.Point ($form.Left + $_.X - $state.grip.X), ($form.Top + $_.Y - $state.grip.Y) } })
$shrink = New-Dot 'shrink' 446
$shut = New-Dot 'shut' 474
$shrink.Add_Click({ $form.WindowState = 'Minimized' })
$shut.Add_Click({ $form.Close() })

$label = New-Object Windows.Forms.Label
$label.Text = 'Fluxer folder'
$label.ForeColor = $theme.faint
Place $label 18 46 300 18
$field = New-Object Windows.Forms.Panel
$field.Add_Paint({ Fill-Control $_.Graphics $theme.field $(if ($box.Focused) { $theme.accent } else { $theme.button }) $field.Size })
Place $field 18 68 358 30
$box = New-Object Windows.Forms.TextBox
$box.Name = 'folder'
$box.AccessibleName = 'Fluxer folder'
$box.BorderStyle = 'None'
$box.BackColor = $theme.field
$box.ForeColor = $theme.text
$box.Width = $field.Width - [int](20 * $scale)
$box.Location = New-Object Drawing.Point ([int](10 * $scale)), ([int](($field.Height - $box.Height) / 2))
$box.Add_GotFocus({ $field.Invalidate() })
$box.Add_LostFocus({ $field.Invalidate() })
$field.Add_Click({ [void]$box.Focus() })
$field.Controls.Add($box)
$browse = New-Button 'browse' 386 68
$browse.Text = 'Browse...'
$status = New-Object Windows.Forms.Label
$status.Name = 'status'
$status.UseMnemonic = $false
$status.AutoEllipsis = $true
Place $status 18 112 464 54
$remove = New-Button 'remove' 174 178
$remove.Text = 'Remove'
$install = New-Button 'install' 280 178
$install.Text = 'Install'
$close = New-Button 'close' 386 178
$close.Text = 'Close'
$form.AcceptButton = $install
$form.CancelButton = $close
$remove.Enabled = $false
$install.Enabled = $false

function Lock($busy) {
    $state.busy = $busy
    foreach ($control in $browse, $close) { $control.Enabled = -not $busy }
    # Not disabled, which Windows draws in colours of its own.
    $box.ReadOnly = $busy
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
    $status.ForeColor = switch ($view.tone) { 'good' { $theme.good } 'bad' { $theme.bad } default { $theme.text } }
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

$form.Add_Shown({
    # This PowerShell was started hidden, which Windows applies to the first showing of a window.
    $form.Visible = $false
    $form.Visible = $true
    # To the front, as the program that was clicked on is another one.
    $form.TopMost = $true
    $form.Activate()
    $form.TopMost = $false
})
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
