param(
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    [int]$HealthFailureThreshold = 3,
    [int]$RestartDelaySeconds = 5
)
$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath($Root)
$Backend = Join-Path $Root 'dark_chess'
$NodeModules = Join-Path $Backend 'node_modules'
$ServerEntry = Join-Path $Backend 'server.ts'
$TsxEntry = Join-Path $NodeModules 'tsx\dist\cli.mjs'
$CaddyExe = Join-Path $Root 'CADDY\caddy.exe'
$Caddyfile = Join-Path $Root 'CADDY\Caddyfile'
$ConfigFile = Join-Path $Root 'CADDY\supervisor.json'
$LogDirectory = Join-Path $Root 'logs'
$DataDirectory = Join-Path $Backend 'data'
$NodeHealthUrl = 'http://127.0.0.1:3000/health'
$ProxyHealthUrl = 'https://darkchess.duckdns.org/health'
foreach ($required in @($Backend, $NodeModules, $ServerEntry, $TsxEntry, $CaddyExe, $Caddyfile)) {
    if (-not (Test-Path -LiteralPath $required)) { throw "Required production file or directory is missing: $required" }
}
$NodeExe = (Get-Command 'node.exe' -ErrorAction Stop).Source
New-Item -ItemType Directory -Force -Path $LogDirectory, $DataDirectory | Out-Null
if (Test-Path -LiteralPath $ConfigFile) {
    $runtimeConfig = Get-Content -LiteralPath $ConfigFile -Raw | ConvertFrom-Json
    if ($runtimeConfig.CaddyAppData) { $env:APPDATA = [string]$runtimeConfig.CaddyAppData }
}
$env:DARK_CHESS_DATA_DIR = $DataDirectory
$env:NODE_ENV = 'production'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Write-SupervisorLog([string]$Message) {
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $Message
    Add-Content -LiteralPath (Join-Path $LogDirectory 'supervisor.log') -Value $line -Encoding UTF8
}
function Start-ManagedProcess([string]$Name, [string]$FilePath, [string[]]$Arguments, [string]$WorkingDirectory) {
    $stdout = Join-Path $LogDirectory "$Name.out.log"
    $stderr = Join-Path $LogDirectory "$Name.err.log"
    $process = Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    Write-SupervisorLog "Started $Name (PID $($process.Id))."
    return $process
}
function Test-HttpHealth([string]$Url) {
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
        if ($response.StatusCode -ne 200) { return $false }
        $body = $response.Content | ConvertFrom-Json
        return ($body.status -eq 'ok')
    } catch { return $false }
}
function Stop-ManagedProcess($Process, [string]$Name) {
    if ($null -ne $Process) {
        $Process.Refresh()
        if (-not $Process.HasExited) {
            Write-SupervisorLog "Stopping $Name (PID $($Process.Id))."
            Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
            try { $Process.WaitForExit(10000) | Out-Null } catch {}
        }
    }
}
function Start-Node {
    if (-not (Test-HttpHealth $NodeHealthUrl)) {
        return Start-ManagedProcess 'node' $NodeExe @($TsxEntry, $ServerEntry) $Backend
    }
    Write-SupervisorLog 'Node health endpoint already responds; leaving the existing backend untouched.'
    return $null
}
function Start-Caddy {
    & $CaddyExe validate --config $Caddyfile --adapter caddyfile 2>&1 | Add-Content -LiteralPath (Join-Path $LogDirectory 'caddy-validate.log') -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'Caddyfile validation failed; refusing to start Caddy.' }
    return Start-ManagedProcess 'caddy' $CaddyExe @('run', '--config', $Caddyfile, '--adapter', 'caddyfile') (Split-Path -Parent $CaddyExe)
}
Write-SupervisorLog "Supervisor started. Root=$Root"
$nodeProcess = $null
$caddyProcess = $null
$nodeFailures = 0
$proxyFailures = 0
try {
    $nodeProcess = Start-Node
    $caddyProcess = Start-Caddy
    while ($true) {
        Start-Sleep -Seconds 10
        if ($null -ne $nodeProcess) {
            $nodeProcess.Refresh()
            if ($nodeProcess.HasExited) {
                Write-SupervisorLog "Node exited with code $($nodeProcess.ExitCode)."
                $nodeProcess = Start-Node
                Start-Sleep -Seconds $RestartDelaySeconds
                continue
            }
        }
        if (-not (Test-HttpHealth $NodeHealthUrl)) {
            $nodeFailures++
            Write-SupervisorLog "Node health check failed ($nodeFailures/$HealthFailureThreshold)."
            if ($nodeFailures -ge $HealthFailureThreshold) {
                Stop-ManagedProcess $nodeProcess 'Node'
                $nodeProcess = Start-Node
                $nodeFailures = 0
                Start-Sleep -Seconds $RestartDelaySeconds
            }
        } else { $nodeFailures = 0 }
        if ($null -ne $caddyProcess) {
            $caddyProcess.Refresh()
            if ($caddyProcess.HasExited) {
                Write-SupervisorLog "Caddy exited with code $($caddyProcess.ExitCode)."
                $caddyProcess = Start-Caddy
                $proxyFailures = 0
                continue
            }
        }
        if (Test-HttpHealth $ProxyHealthUrl) {
            $proxyFailures = 0
        } else {
            $proxyFailures++
            Write-SupervisorLog "Public HTTPS proxy health check failed ($proxyFailures/$HealthFailureThreshold)."
            if ($proxyFailures -ge $HealthFailureThreshold -and (Test-HttpHealth $NodeHealthUrl)) {
                Stop-ManagedProcess $caddyProcess 'Caddy'
                $caddyProcess = Start-Caddy
                $proxyFailures = 0
                Start-Sleep -Seconds $RestartDelaySeconds
            }
        }
    }
} finally {
    Write-SupervisorLog 'Supervisor is stopping.'
    Stop-ManagedProcess $caddyProcess 'Caddy'
    Stop-ManagedProcess $nodeProcess 'Node'
}
