param([string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath($Root)
$Supervisor = Join-Path $Root 'scripts\windows\Run-DarkChessSupervisor.ps1'
$Backend = Join-Path $Root 'dark_chess'
$CaddyExe = Join-Path $Root 'CADDY\caddy.exe'
$Caddyfile = Join-Path $Root 'CADDY\Caddyfile'
$ConfigFile = Join-Path $Root 'CADDY\supervisor.json'
$TaskName = 'DarkChess-Production'
if (-not (Test-Path -LiteralPath $Supervisor)) { throw "Supervisor script not found: $Supervisor" }
if (-not (Test-Path -LiteralPath (Join-Path $Backend 'node_modules\tsx\dist\cli.mjs'))) { throw 'Backend dependencies are missing. Run npm ci in dark_chess first.' }
if (-not (Get-Command 'node.exe' -ErrorAction SilentlyContinue)) { throw 'node.exe was not found in PATH. Install Node.js 22 LTS and ensure it is available in the system PATH.' }
if (-not (Test-Path -LiteralPath $CaddyExe)) { throw "Caddy executable not found: $CaddyExe" }
if (-not (Test-Path -LiteralPath $Caddyfile)) { throw "Caddyfile not found: $Caddyfile" }
$runtimeConfig = [ordered]@{ CaddyAppData = $env:APPDATA; CreatedAt = (Get-Date).ToString('o') }
$runtimeConfig | ConvertTo-Json | Set-Content -LiteralPath $ConfigFile -Encoding UTF8
$PowerShell = Join-Path $PSHOME 'powershell.exe'
$arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $Supervisor + '" -Root "' + $Root + '"'
$action = New-ScheduledTaskAction -Execute $PowerShell -Argument $arguments -WorkingDirectory $Root
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Supervises the Dark Chess Node.js backend and Caddy reverse proxy.' -Force | Out-Null
Write-Host "Scheduled task '$TaskName' was registered." -ForegroundColor Green
Write-Host 'It starts at the next Windows startup. It has NOT been started in this session.'
Write-Host 'Before starting it manually, stop any Node.js or Caddy instances currently running in interactive consoles.'
Write-Host "To start: Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "To inspect: Get-ScheduledTaskInfo -TaskName '$TaskName'"
