# Pentarch Local Bridge - removes the service, its files and the desktop shortcut (run through uninstall.bat).
$ErrorActionPreference = 'Continue'
$TaskName = 'Pentarch Local Bridge'
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*LocalBridge*bridge.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Remove-Item -Recurse -Force (Join-Path $env:ProgramData 'Pentarch\LocalBridge') -ErrorAction SilentlyContinue
Remove-Item -Force (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Pentarch Bridge status.url') -ErrorAction SilentlyContinue
Write-Host ""
Write-Host "  Pentarch Local Bridge removed from this computer." -ForegroundColor Green
Write-Host ""
