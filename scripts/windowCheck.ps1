# SPDX-License-Identifier: GPL-3.0-or-later
# Clicks through the installer's window on Windows, with a stand-in for Fluxer, and keeps pictures.
#   powershell -ExecutionPolicy Bypass -File scripts\windowCheck.ps1 dist\SolderInstaller.exe pictures
# Refuses to run where Fluxer or Solder is installed.
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Pictures)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -Namespace Check -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool PostMessage(int window, int message, int w, int l);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int SendMessage(int window, int message, int w, string text);
'@
$Exe = (Resolve-Path $Exe).Path
[void](New-Item -ItemType Directory -Force $Pictures)
$Pictures = (Resolve-Path $Pictures).Path
$solder = Join-Path $env:LOCALAPPDATA 'solder'
$usual = Join-Path $env:LOCALAPPDATA 'fluxer_desktop'
if ((Test-Path $solder) -or (Test-Path $usual)) { throw 'Fluxer or Solder is installed here. This would change it.' }

$automation = [Windows.Automation.AutomationElement]
$root = $automation::RootElement

function New-Fluxer($dir) {
    [void](New-Item -ItemType Directory -Force (Join-Path $dir 'resources'))
    Set-Content (Join-Path $dir 'Fluxer.exe') ''
    $env:ARCHIVE = Join-Path $dir 'resources\app.asar'
    node -e "import('./src/desktop/asar.ts').then(({ writeAsar }) => fs.writeFileSync(process.env.ARCHIVE, writeAsar({ 'package.json': JSON.stringify({ main: 'main.js' }), 'main.js': '' })))"
    if ($LASTEXITCODE) { throw 'could not make a stand-in for Fluxer' }
}
function Wait-For($what, $seconds, [scriptblock]$test) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) {
        $found = & $test
        if ($found) { return $found }
        Start-Sleep -Milliseconds 200
    }
    throw "waited $seconds seconds for $what"
}
function Find-Window {
    $root.FindAll('Children', [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -match '^Solder \d' } | Select-Object -First 1
}
function Get-Part($name) {
    # By class and text, as UI Automation does not know the kind of a control everywhere.
    $script:window.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | Where-Object {
        $class, $text = $_.Current.ClassName, $_.Current.Name
        switch ($name) {
            'folder' { $class -match '\.EDIT\.' }
            'status' { $class -match '\.STATIC\.' -and $text -ne 'Fluxer folder' }
            default { $class -match '\.BUTTON\.' -and $text -eq $name }
        }
    } | Select-Object -First 1
}
function Get-Terminals {
    @($root.FindAll('Children', [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ClassName -in 'ConsoleWindowClass', 'CASCADIA_HOSTING_WINDOW_CLASS' }).Count
}
function Wait-Status($pattern) {
    [void](Wait-For "the status to match '$pattern'" 60 { (Get-Part 'status').Current.Name -match $pattern })
    Write-Host "ok: $((Get-Part 'status').Current.Name)"
}
function Click($name) {
    [void](Wait-For "$name to be ready" 10 { (Get-Part $name).Current.IsEnabled })
    [void][Check.Native]::PostMessage((Get-Part $name).Current.NativeWindowHandle, 0x00F5, 0, 0) # BM_CLICK
}
function Set-Folder($path) {
    [void][Check.Native]::SendMessage((Get-Part 'folder').Current.NativeWindowHandle, 0x000C, 0, $path) # WM_SETTEXT
}
function Save-Picture($name) {
    # Windows may still be moving it.
    Start-Sleep -Seconds 1
    # Only the window, as the rest of the screen may be private.
    $area = $script:window.Current.BoundingRectangle
    if ($area.IsEmpty) { return }
    $picture = New-Object Drawing.Bitmap ([int]$area.Width), ([int]$area.Height)
    [Drawing.Graphics]::FromImage($picture).CopyFromScreen([int]$area.X, [int]$area.Y, 0, 0, $picture.Size)
    $picture.Save((Join-Path $Pictures "$name.png"))
}
function Assert($what, $true_) {
    if (-not $true_) { throw "not so: $what" }
    Write-Host "ok: $what"
}

$other = Join-Path $env:TEMP 'other fluxer'
$terminals = Get-Terminals
$process = $null
try {
    New-Fluxer (Join-Path $usual 'current')
    New-Fluxer $other

    $process = Start-Process $Exe -PassThru
    $script:window = Wait-For 'the window' 60 { Find-Window }
    Wait-Status 'without Solder'
    Save-Picture '1-found'
    Assert 'no terminal was opened' ((Get-Terminals) -eq $terminals)
    Assert 'the window can be seen' (-not $script:window.Current.IsOffscreen)
    Assert 'the folder was found' ((Get-Part 'folder').Current.Name -like '*\fluxer_desktop\current')

    Click 'install'
    Wait-Status '^Solder is installed\.'
    Save-Picture '2-installed'
    Assert 'Solder is in its folder' (Test-Path (Join-Path $solder 'main.mjs'))
    Assert 'the command line works' ((& $Exe status | Out-String) -match 'patched')

    Set-Folder (Join-Path $env:TEMP 'nothing here')
    Wait-Status 'not in this folder'
    Save-Picture '3-nothing'
    Set-Folder """$(Join-Path $other 'Fluxer.exe')"""
    Wait-Status 'without Solder'

    Set-Folder (Join-Path $usual 'current')
    Wait-Status 'Solder is installed here'
    Click 'remove'
    Wait-Status '^Solder is removed'
    Save-Picture '4-removed'
    Assert 'Solder is gone' (-not (Test-Path $solder))

    Click 'close'
    Assert 'the installer ends with its window' ($process.WaitForExit(20000))
} catch {
    if ($script:window) { Save-Picture 'failed' }
    throw
} finally {
    if ($process -and -not $process.HasExited) { $process.Kill() }
    foreach ($made in $usual, $other, $solder) { if (Test-Path $made) { Remove-Item -Recurse -Force $made } }
}
