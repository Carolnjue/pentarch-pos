# Pentarch Local Bridge - Windows installer (by Pentarch Systems)
# Installs the bridge as a background service that starts with Windows (a Scheduled Task running as SYSTEM,
# restarted automatically if it stops). No tray icon, nothing to keep open.
# Run through install.bat (it asks for administrator rights), or:
#   powershell -ExecutionPolicy Bypass -File install.ps1 [-Port 9101] [-Origins "https://..."]
param(
  [int]$Port = 9101,
  [string]$Origins = ""
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Pentarch Local Bridge'
$Dir = Join-Path $env:ProgramData 'Pentarch\LocalBridge'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Source = Join-Path (Split-Path -Parent $Here) 'bridge.mjs'

function Say($t) { Write-Host "  $t" }
function Fail($t) { Write-Host ""; Write-Host "  PROBLEM: $t" -ForegroundColor Red; Write-Host ""; exit 1 }

Write-Host ""
Write-Host "  Pentarch Local Bridge - installing" -ForegroundColor Cyan
Write-Host ""

# 1. Administrator rights (needed to install a service for all users)
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Fail "Run install.bat again and choose Yes when Windows asks for permission." }

# 2. Node.js 18 or newer
function Find-Node {
  $c = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) { if (Test-Path $p) { return $p } }
  return $null
}
$node = Find-Node
if (-not $node) {
  Say "Node.js is not installed. Installing it now (this needs the internet)..."
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if (-not $winget) { Fail "Install Node.js LTS from https://nodejs.org (choose 'Windows Installer'), then run install.bat again." }
  & winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements | Out-Null
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $node = Find-Node
  if (-not $node) { Fail "Node.js could not be installed automatically. Install Node.js LTS from https://nodejs.org, then run install.bat again." }
}
$ver = (& $node -v).Trim()
if ([int]($ver.TrimStart('v').Split('.')[0]) -lt 18) { Fail "Node.js $ver is too old. Install Node.js LTS (18 or newer) from https://nodejs.org, then run install.bat again." }
Say "Node.js $ver found."

# 3. Copy the bridge
if (-not (Test-Path $Source)) { Fail "bridge.mjs is missing. Keep the whole local-bridge folder together and run install.bat from its windows folder." }
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Copy-Item $Source (Join-Path $Dir 'bridge.mjs') -Force
$envLine = if ($Origins) { "set PPB_ORIGINS=$Origins" } else { "rem default sites: see README" }
$run = @"
@echo off
rem Started by the '$TaskName' scheduled task. Output goes to bridge.log next to this file.
set PPB_PORT=$Port
$envLine
"$node" "%~dp0bridge.mjs" >> "%~dp0bridge.log" 2>&1
"@
Set-Content -Path (Join-Path $Dir 'run-bridge.cmd') -Value $run -Encoding ASCII
Say "Copied to $Dir"

# 4. The service: start at boot, run as SYSTEM, restart every minute if it stops, never time out
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Dir\run-bridge.cmd`"" -WorkingDirectory $Dir
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Lets Pentarch POS print to network receipt printers and reach KRA VSCU. By Pentarch Systems.' | Out-Null
Start-ScheduledTask -TaskName $TaskName
Say "Service installed: it starts with Windows and restarts by itself."

# 5. A desktop shortcut to check it, for shop staff
try {
  $lnk = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Pentarch Bridge status.url'
  Set-Content -Path $lnk -Value "[InternetShortcut]`r`nURL=http://127.0.0.1:$Port/health" -Encoding ASCII
} catch { }

# 6. Check it answers
$ok = $false
for ($i = 0; $i -lt 15 -and -not $ok; $i++) {
  Start-Sleep -Seconds 1
  try { $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2; if ($r.ok) { $ok = $true } } catch { }
}
Write-Host ""
if ($ok) {
  Write-Host "  DONE. Pentarch Local Bridge is running on http://127.0.0.1:$Port" -ForegroundColor Green
  Write-Host "  In Pentarch POS: Settings > Printing > Network, enter the printer's IP, press 'Save and print test'."
} else {
  Fail "The service was installed but does not answer yet. Restart the computer; if it still does not answer, send $Dir\bridge.log to Pentarch support."
}
Write-Host ""
