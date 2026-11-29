# Mnemo installer for Windows.
#
#   irm https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/install.ps1 | iex
#
# What it does (it shows this plan and asks before changing anything):
#   1. Uses your Node.js if it is 22 or newer. Otherwise downloads a portable Node.js 22 into
#      %LOCALAPPDATA%\Mnemo\node (checked against nodejs.org's SHA-256 list). No admin rights.
#   2. npm install -g mnemo-app (into your user profile).
#   3. Start menu and desktop shortcuts "Mnemo".
#   4. Starts Mnemo and opens it in your browser.
# Safe to run again: it updates Mnemo and skips what is already there.
# Undo everything with: mnemo uninstall   (your learning data is kept)
#
# Options (when saved as a file): -Yes, -NoLaunch, -NoShortcuts, -DryRun, -TrustLocalHttps.
# With `irm | iex`, set $env:MNEMO_YES = "1" first to skip the question.

[CmdletBinding()]
param(
  [switch]$Yes,
  [switch]$NoLaunch,
  [switch]$NoShortcuts,
  [switch]$DryRun,
  [switch]$TrustLocalHttps
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
if ($env:MNEMO_YES -eq "1") { $Yes = $true }

$NodeMajor = 22
$Package = "mnemo-app"
$AppDir = Join-Path $env:LOCALAPPDATA "Mnemo"
$PortableNode = Join-Path $AppDir "node"
$MnemoHome = if ($env:MNEMO_HOME) { $env:MNEMO_HOME } else { Join-Path $HOME ".mnemo" }
$StartMenu = Join-Path ([Environment]::GetFolderPath("Programs")) "Mnemo.lnk"
$Desktop = Join-Path ([Environment]::GetFolderPath("Desktop")) "Mnemo.lnk"

function Write-Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }

function Get-NodeMajor($nodeExe) {
  try {
    $v = & $nodeExe --version 2>$null
    if ($v -match "^v(\d+)\.") { return [int]$Matches[1] }
  } catch {}
  return 0
}

# ---------------------------------------------------------------- plan
$nodeExe = $null
$systemNode = Get-Command node -ErrorAction SilentlyContinue
if ($systemNode -and (Get-NodeMajor $systemNode.Source) -ge $NodeMajor) {
  $nodeExe = $systemNode.Source
} elseif (Test-Path (Join-Path $PortableNode "node.exe")) {
  if ((Get-NodeMajor (Join-Path $PortableNode "node.exe")) -ge $NodeMajor) {
    $nodeExe = Join-Path $PortableNode "node.exe"
  }
}
$needNode = -not $nodeExe
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }

Write-Host ""
Write-Host "Mnemo installer" -ForegroundColor White
Write-Host "This will:"
if ($needNode) {
  Write-Host "  - download portable Node.js $NodeMajor ($arch) from nodejs.org into $PortableNode"
} else {
  Write-Host "  - use Node.js at $nodeExe"
}
Write-Host "  - save a backup of existing learning data before updating Mnemo"
Write-Host "  - run: npm install -g $Package@latest"
if (-not $NoShortcuts) { Write-Host "  - create shortcuts: $StartMenu, $Desktop" }
if (-not $NoLaunch) { Write-Host "  - start Mnemo on https://127.0.0.1:7443 and open it after certificate trust" }
Write-Host "No admin rights needed. Undo with: mnemo uninstall"
Write-Host ""

if ($DryRun) { Write-Host "Dry run: nothing changed."; return }
if (-not $Yes) {
  $answer = Read-Host "Continue? [Y/n]"
  if ($answer -and $answer.Trim().ToLower() -notin @("y", "yes")) { Write-Host "Nothing changed."; return }
  if (-not $NoLaunch -and -not $TrustLocalHttps) {
    $trustAnswer = Read-Host "Trust Mnemo's separate local HTTPS root for this Windows user? [y/N]"
    $TrustLocalHttps = $trustAnswer -and $trustAnswer.Trim().ToLower() -in @("y", "yes")
  }
}

New-Item -ItemType Directory -Force -Path $AppDir, $MnemoHome | Out-Null

# ---------------------------------------------------------------- node
if ($needNode) {
  Write-Step "Downloading Node.js $NodeMajor"
  $base = "https://nodejs.org/dist/latest-v$NodeMajor.x"
  $sums = (Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content
  $line = ($sums -split "`n") | Where-Object { $_ -match "node-v[\d.]+-win-$arch\.zip$" } | Select-Object -First 1
  if (-not $line) { throw "Couldn't find a Node.js $NodeMajor build for win-$arch." }
  $hash, $file = $line.Trim() -split "\s+"
  $zip = Join-Path $env:TEMP $file
  Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $zip
  $actual = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
  if ($actual -ne $hash.ToLower()) { Remove-Item $zip; throw "Checksum mismatch for $file; download aborted." }
  $tmp = Join-Path $env:TEMP "mnemo-node-$([guid]::NewGuid())"
  Expand-Archive -Path $zip -DestinationPath $tmp
  if (Test-Path $PortableNode) { Remove-Item -Recurse -Force $PortableNode }
  Move-Item (Get-ChildItem $tmp | Select-Object -First 1).FullName $PortableNode
  Remove-Item -Recurse -Force $tmp, $zip
  $nodeExe = Join-Path $PortableNode "node.exe"
}

$nodeDir = Split-Path $nodeExe
$env:Path = "$nodeDir;$env:Path"
$usingPortable = $nodeDir -eq $PortableNode
if ($usingPortable) {
  # Global npm packages of the portable Node live next to it; put it on the user PATH once.
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not ($userPath -split ";" | Where-Object { $_ -eq $PortableNode })) {
    [Environment]::SetEnvironmentVariable("Path", "$PortableNode;$userPath", "User")
  }
}

# ---------------------------------------------------------------- mnemo
$npmCmd = Join-Path $nodeDir "npm.cmd"
$prefixOutput = & $npmCmd prefix -g
if ($LASTEXITCODE -ne 0 -or -not $prefixOutput) { throw "Could not determine the npm install folder." }
$prefix = $prefixOutput.Trim()
$installed = Join-Path $prefix "node_modules/$Package"
if ((Test-Path -LiteralPath $installed) -or (Test-Path -LiteralPath (Join-Path $MnemoHome "install.json"))) {
  Write-Step "Backing up Mnemo before updating"
  if (Test-Path -LiteralPath (Join-Path $installed "node_modules/@mnemo/server/src/cli/backup.ts")) {
    & $nodeExe (Join-Path $installed "bin/mnemo.mjs") backup --before-update
    if ($LASTEXITCODE -ne 0) { throw "Backup failed. Mnemo was not updated." }
  } else {
    # Older installs have no backup command. Run the new CLI from a separate prefix.
    $tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
    $stage = Join-Path $tempRoot "mnemo-update-$([guid]::NewGuid())"
    New-Item -ItemType Directory -Path $stage | Out-Null
    try {
      # A local prefix also works with registry releases affected by npm's global fsevents bug.
      & $npmCmd install --prefix $stage "$Package@latest" --no-fund --no-audit
      if ($LASTEXITCODE -ne 0) { throw "Could not stage the backup command. Mnemo was not updated." }
      & $nodeExe (Join-Path $stage "node_modules/$Package/bin/mnemo.mjs") backup --before-update
      if ($LASTEXITCODE -ne 0) { throw "Backup failed. Mnemo was not updated." }
    } finally {
      $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
      if ((Split-Path -Parent $resolvedStage) -eq $tempRoot) {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
      }
    }
  }
}

Write-Step "Installing Mnemo (npm install -g $Package)"
& $npmCmd install -g "$Package@latest" --no-fund --no-audit
if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)." }

$mnemoCmd = Join-Path $prefix "mnemo.cmd"
if (-not (Test-Path $mnemoCmd)) { throw "mnemo.cmd not found in $prefix." }
$desktopHttps = Test-Path -LiteralPath (Join-Path $installed "node_modules/@mnemo/server/src/desktop-https.ts")
if (-not $desktopHttps) { throw "This registry release does not have desktop HTTPS yet. Retry the installer once the HTTPS release is available." }
$launchArgs = "--open"

# ---------------------------------------------------------------- shortcuts
$shortcuts = @()
if (-not $NoShortcuts) {
  Write-Step "Creating shortcuts"
  $shell = New-Object -ComObject WScript.Shell
  foreach ($path in @($StartMenu, $Desktop)) {
    $lnk = $shell.CreateShortcut($path)
    $lnk.TargetPath = $mnemoCmd
    $lnk.Arguments = $launchArgs
    $lnk.WorkingDirectory = $HOME
    $lnk.WindowStyle = 7  # minimized: the server window stays out of the way
    $lnk.Description = "Mnemo: learning tools on top of your AI agent"
    $lnk.Save()
    $shortcuts += $path
  }
}

$record = [ordered]@{
  installedAt = (Get-Date).ToString("o")
  installer = "install.ps1"
  shortcuts = $shortcuts
  portableNode = if ($usingPortable) { $PortableNode } else { $null }
}
$record | ConvertTo-Json | Out-File -Encoding utf8 (Join-Path $MnemoHome "install.json")

Write-Host ""
Write-Host "Mnemo is installed. Start it from the Start menu or run: mnemo $launchArgs" -ForegroundColor Green
Write-Host "Check your setup any time with: mnemo doctor"

if (-not $NoLaunch) {
  Write-Step "Starting Mnemo"
  if ($TrustLocalHttps) { $launchArgs += " --trust-local-https" }
  if (-not $TrustLocalHttps) {
    Write-Host "Approve the certificate once with: mnemo trust-local-https"
    Write-Host "Open https://127.0.0.1:7443 after approval."
  }
  Start-Process -FilePath $mnemoCmd -ArgumentList $launchArgs -WindowStyle Minimized
}
