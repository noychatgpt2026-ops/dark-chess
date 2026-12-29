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
$serverSource = Get-Content -LiteralPath $ServerEntry -Raw -Encoding UTF8
$versionMatch = [regex]::Match($serverSource, '(?m)^\s*const\s+\S+\s*=\s*(\d+)\s*;')
if (-not $versionMatch.Success) { throw 'Cannot determine expected server version from server.ts.' }
$ExpectedServerVersion = $versionMatch.Groups[1].Value
$CaddyAdminUrl = 'http://127.0.0.1:2019/config/'
foreach ($required in @($Backend, $NodeModules, $ServerEntry, $TsxEntry, $CaddyExe, $Caddyfile)) {
    if (-not (Test-Path -LiteralPath $required)) { throw "Required production file or directory is missing: $required" }
}
if (-not (Test-Path -LiteralPath $ConfigFile)) { throw "Runtime config is missing: $ConfigFile. Run Install-DarkChessTask.ps1 first." }
$runtimeConfig = Get-Content -LiteralPath $ConfigFile -Raw | ConvertFrom-Json
$NodeExe = [string]$runtimeConfig.NodeExe
if (-not $NodeExe -or -not (Test-Path -LiteralPath $NodeExe)) { throw "Configured node.exe is missing: $NodeExe. Re-run the installer." }
if ($runtimeConfig.CaddyAppData) { $env:APPDATA = [string]$runtimeConfig.CaddyAppData }
$env:DARK_CHESS_DATA_DIR = $DataDirectory
$env:NODE_ENV = 'production'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
New-Item -ItemType Directory -Force -Path $LogDirectory, $DataDirectory | Out-Null

function Rotate-Log([string]$Path, [long]$MaxBytes = 10MB) {
    if (Test-Path -LiteralPath $Path) {
        if ((Get-Item -LiteralPath $Path).Length -ge $MaxBytes) {
            $old = "$Path.1"
            Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue
            Move-Item -LiteralPath $Path -Destination $old -Force
        }
    }
}
function Write-SupervisorLog([string]$Message) {
    $path = Join-Path $LogDirectory 'supervisor.log'
    Rotate-Log $path
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $Message
    Add-Content -LiteralPath $path -Value $line -Encoding UTF8
}
$LogRetentionDays = 90
$ManagedLogNames = @(
    'supervisor.log', 'supervisor.log.1',
    'node.out.log', 'node.out.log.1',
    'node.err.log', 'node.err.log.1',
    'caddy.out.log', 'caddy.out.log.1',
    'caddy.err.log', 'caddy.err.log.1',
    'caddy-validate.log'
)
function Remove-ExpiredManagedLogs {
    $cutoff = [DateTime]::UtcNow.AddDays(-$LogRetentionDays)
    $minimumValidCreationTime = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
    $expired = @(Get-ChildItem -LiteralPath $LogDirectory -File -ErrorAction SilentlyContinue |
        Where-Object {
            if ($ManagedLogNames -notcontains $_.Name) { return $false }

            # Some file systems return a sentinel/pre-1970 creation timestamp.
            # In that case use the last modification time rather than treating
            # the file as newly created or silently skipping its retention limit.
            $effectiveTimestamp = $_.CreationTimeUtc
            if ($effectiveTimestamp -lt $minimumValidCreationTime) {
                $effectiveTimestamp = $_.LastWriteTimeUtc
            }
            $effectiveTimestamp -lt $cutoff
        })
    $removed = 0
    foreach ($file in $expired) {
        try {
            Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop
            $removed++
        } catch {
            # A process may still hold an old stdout/stderr file open. Do not
            # interrupt supervision; retry the expired file on the next pass.
            Write-SupervisorLog "Could not remove expired log $($file.Name); will retry after it is released."
        }
    }
    return $removed
}
function Start-ManagedProcess([string]$Name, [string]$FilePath, [string[]]$Arguments, [string]$WorkingDirectory) {
    $stdout = Join-Path $LogDirectory "$Name.out.log"
    $stderr = Join-Path $LogDirectory "$Name.err.log"
    Rotate-Log $stdout
    Rotate-Log $stderr
    $process = Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    Write-SupervisorLog "Started $Name (PID $($process.Id))."
    return [pscustomobject]@{ Process = $process; Owned = $true }
}
function Get-HttpHealth([string]$Url) {
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
        if ($response.StatusCode -ne 200) { return $null }
        $body = $response.Content | ConvertFrom-Json
        if ($body.status -ne 'ok') { return $null }
        return $body
    } catch { return $null }
}
function Test-HttpHealth([string]$Url) {
    return ($null -ne (Get-HttpHealth $Url))
}
function Test-CaddyAdmin {
    try {
        $response = Invoke-WebRequest -Uri $CaddyAdminUrl -UseBasicParsing -TimeoutSec 3
        return ($response.StatusCode -eq 200)
    } catch { return $false }
}
function Find-ExistingNode {
    # Identify the actual Node process owning the backend listener, then walk
    # its parent chain to the tsx CLI root so the complete process tree is managed.
    $processes = @(Get-CimInstance Win32_Process)
    $byId = @{}
    foreach ($item in $processes) { $byId[[int]$item.ProcessId] = $item }

    $listener = Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $listener) { return $null }

    $listenerId = [int]$listener.OwningProcess
    if (-not $byId.ContainsKey($listenerId)) { return $null }
    $listenerProcess = $byId[$listenerId]
    $expectedNode = [System.IO.Path]::GetFullPath($NodeExe)
    if ($listenerProcess.Name -ine 'node.exe' -or -not $listenerProcess.ExecutablePath -or
        [System.IO.Path]::GetFullPath($listenerProcess.ExecutablePath) -ine $expectedNode -or
        $listenerProcess.CommandLine -notmatch 'server\.ts') {
        Write-SupervisorLog "Port 3000 is owned by an unexpected process (PID $listenerId); refusing to adopt it."
        return $null
    }

    $root = $listenerProcess
    $current = $listenerProcess
    while ($current.ParentProcessId -and $byId.ContainsKey([int]$current.ParentProcessId)) {
        $parent = $byId[[int]$current.ParentProcessId]
        if ($parent.Name -ine 'node.exe' -or -not $parent.ExecutablePath -or
            [System.IO.Path]::GetFullPath($parent.ExecutablePath) -ine $expectedNode) { break }
        $root = $parent
        if ($parent.CommandLine -match 'tsx[\\/]+dist[\\/]+cli\.mjs' -and $parent.CommandLine -match 'server\.ts') { break }
        $current = $parent
    }

    try {
        $p = Get-Process -Id ([int]$root.ProcessId) -ErrorAction Stop
        return [pscustomobject]@{ Process = $p; Owned = $false; ListenerProcessId = $listenerId }
    } catch { return $null }
}
function Find-ExistingCaddy {
    $expected = [System.IO.Path]::GetFullPath($CaddyExe)
    $candidate = Get-CimInstance Win32_Process | Where-Object {
        $_.Name -ieq 'caddy.exe' -and $_.ExecutablePath -and
        ([System.IO.Path]::GetFullPath($_.ExecutablePath) -ieq $expected)
    } | Select-Object -First 1
    if ($candidate) {
        try {
            $p = Get-Process -Id $candidate.ProcessId -ErrorAction Stop
            return [pscustomobject]@{ Process = $p; Owned = $false }
        } catch {}
    }
    return $null
}
function Stop-ManagedProcess($Entry, [string]$Name, [switch]$IncludeAdopted) {
    if ($null -ne $Entry -and ($Entry.Owned -or $IncludeAdopted)) {
        $process = $Entry.Process
        try {
            $process.Refresh()
            if ($Name -eq 'Node') {
                # Stop the tsx/Node descendant tree even if its wrapper exited
                # but the listener child was orphaned.
                if (-not $process.HasExited) {
                    Write-SupervisorLog "Stopping Node process tree (root PID $($process.Id))."
                    & taskkill.exe /PID $process.Id /T /F 2>&1 | Out-Null
                }
                if ($Entry.ListenerProcessId -and [int]$Entry.ListenerProcessId -ne [int]$process.Id) {
                    & taskkill.exe /PID ([int]$Entry.ListenerProcessId) /T /F 2>&1 | Out-Null
                }
                $process.WaitForExit(10000) | Out-Null
            } elseif (-not $process.HasExited) {
                Write-SupervisorLog "Stopping $Name (PID $($process.Id))."
                Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
                $process.WaitForExit(10000) | Out-Null
            }
        } catch {}
    }
}
function Start-Node {
    $health = Get-HttpHealth $NodeHealthUrl
    $existing = Find-ExistingNode
    if ($existing) {
        $runningVersion = if ($null -ne $health -and $null -ne $health.PSObject.Properties['serverVersion']) {
            [string]$health.serverVersion
        } else { 'unknown' }

        if ($runningVersion -eq $ExpectedServerVersion) {
            Write-SupervisorLog "Adopted Node version $runningVersion (root PID $($existing.Process.Id), listener PID $($existing.ListenerProcessId))."
            return $existing
        }

        Write-SupervisorLog "Existing Node version $runningVersion differs from source version $ExpectedServerVersion; restarting the complete process tree."
        Stop-ManagedProcess $existing 'Node' -IncludeAdopted

        $deadline = (Get-Date).AddSeconds(15)
        do {
            $listener = Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue |
                Select-Object -First 1
            if (-not $listener) { break }
            Start-Sleep -Milliseconds 500
        } while ((Get-Date) -lt $deadline)

        if ($listener) {
            throw "Old Node process did not release port 3000 (PID $($listener.OwningProcess)); refusing to start a duplicate."
        }
        return Start-ManagedProcess 'node' $NodeExe @($TsxEntry, $ServerEntry) $Backend
    }

    if ($null -ne $health) {
        Write-SupervisorLog 'Backend health endpoint responds, but its owning Node process could not be identified; not starting a duplicate.'
        return $null
    }
    $listener = Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($listener) {
        Write-SupervisorLog "Port 3000 is occupied by PID $($listener.OwningProcess), which is not the expected backend; refusing to start a duplicate."
        return $null
    }
    return Start-ManagedProcess 'node' $NodeExe @($TsxEntry, $ServerEntry) $Backend
}
function Start-Caddy {
    $existing = Find-ExistingCaddy
    if ($existing) {
        Write-SupervisorLog "Adopted existing Caddy process (PID $($existing.Process.Id))."
        return $existing
    }
    & $CaddyExe validate --config $Caddyfile --adapter caddyfile 2>&1 | Add-Content -LiteralPath (Join-Path $LogDirectory 'caddy-validate.log') -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'Caddyfile validation failed; refusing to start Caddy.' }
    return Start-ManagedProcess 'caddy' $CaddyExe @('run', '--config', $Caddyfile, '--adapter', 'caddyfile') (Split-Path -Parent $CaddyExe)
}

Write-SupervisorLog "Supervisor started. Root=$Root"
$removedLogs = Remove-ExpiredManagedLogs
if ($removedLogs -gt 0) { Write-SupervisorLog "Removed $removedLogs expired diagnostic log file(s) older than $LogRetentionDays days." }
$nextLogPrune = (Get-Date).AddHours(24)
$nodeEntry = $null
$caddyEntry = $null
$nodeFailures = 0
$caddyAdminFailures = 0
try {
    $nodeEntry = Start-Node
    $caddyEntry = Start-Caddy
    while ($true) {
        Start-Sleep -Seconds 10
        if ((Get-Date) -ge $nextLogPrune) {
            try {
                $removedLogs = Remove-ExpiredManagedLogs
                if ($removedLogs -gt 0) { Write-SupervisorLog "Removed $removedLogs expired diagnostic log file(s) older than $LogRetentionDays days." }
            } catch {
                Write-SupervisorLog "Log retention cleanup failed: $($_.Exception.Message)"
            }
            $nextLogPrune = (Get-Date).AddHours(24)
        }
        if ($null -ne $nodeEntry) {
            $nodeEntry.Process.Refresh()
            if ($nodeEntry.Process.HasExited) {
                Write-SupervisorLog "Node exited with code $($nodeEntry.Process.ExitCode)."
                $nodeEntry = Start-Node
                Start-Sleep -Seconds $RestartDelaySeconds
                continue
            }
        }
        if (-not (Test-HttpHealth $NodeHealthUrl)) {
            $nodeFailures++
            Write-SupervisorLog "Node health check failed ($nodeFailures/$HealthFailureThreshold)."
            if ($nodeFailures -ge $HealthFailureThreshold) {
                Stop-ManagedProcess $nodeEntry 'Node' -IncludeAdopted
                $nodeEntry = Start-Node
                $nodeFailures = 0
                Start-Sleep -Seconds $RestartDelaySeconds
            }
        } else { $nodeFailures = 0 }

        if ($null -ne $caddyEntry) {
            $caddyEntry.Process.Refresh()
            if ($caddyEntry.Process.HasExited) {
                Write-SupervisorLog "Caddy exited with code $($caddyEntry.Process.ExitCode)."
                $caddyEntry = Start-Caddy
                $caddyAdminFailures = 0
                continue
            }
        }
        if (Test-CaddyAdmin) {
            $caddyAdminFailures = 0
        } else {
            $caddyAdminFailures++
            Write-SupervisorLog "Local Caddy admin health check failed ($caddyAdminFailures/$HealthFailureThreshold)."
            if ($caddyAdminFailures -ge $HealthFailureThreshold -and $null -ne $caddyEntry -and $caddyEntry.Owned) {
                Stop-ManagedProcess $caddyEntry 'Caddy'
                $caddyEntry = Start-Caddy
                $caddyAdminFailures = 0
                Start-Sleep -Seconds $RestartDelaySeconds
            }
        }
        if (-not (Test-HttpHealth 'https://darkchess.duckdns.org/health')) {
            Write-SupervisorLog 'Public HTTPS health check failed; local process checks remain authoritative, so no restart is triggered by DNS or Internet failures.'
        }
    }
} finally {
    Write-SupervisorLog 'Supervisor is stopping; adopted external processes are left running.'
    Stop-ManagedProcess $caddyEntry 'Caddy'
    Stop-ManagedProcess $nodeEntry 'Node'
}
