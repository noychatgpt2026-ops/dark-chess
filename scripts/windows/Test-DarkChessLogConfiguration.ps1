param([string]$Root = 'C:\dark-chess')
$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath($Root)
$Caddyfile = Join-Path $Root 'CADDY\Caddyfile'
$LogDirectory = Join-Path $Root 'logs'
$DataDirectory = Join-Path $Root 'dark_chess\data'

Write-Host '=== Dark Chess log configuration audit (read-only) ==='
Write-Host "Root: $Root"
Write-Host 'No files, services, tasks or settings will be changed.'

if (Test-Path -LiteralPath $Caddyfile) {
    $caddyLines = @(Get-Content -LiteralPath $Caddyfile -Encoding UTF8)
    $logDirectives = @($caddyLines | Where-Object {
        $_ -match '^\s*log(?:\s|$)' -and $_ -notmatch '^\s*#'
    })
    if ($logDirectives.Count -eq 0) {
        Write-Warning 'No explicit Caddy log directive found. This does not rule out logs from other infrastructure components.'
    } else {
        Write-Host "Explicit Caddy log directive lines: $($logDirectives.Count)"
        $fileTargets = @()
        foreach ($line in $logDirectives) {
            if ($line -match 'output\s+file\s+("[^"]+"|[^\s}]+)') {
                $fileTargets += $Matches[1].Trim('"')
            }
        }
        if ($fileTargets.Count -gt 0) {
            Write-Host 'Caddy file log targets:'
            $fileTargets | Sort-Object -Unique | ForEach-Object { Write-Host "  $_" }
        } else {
            Write-Host 'No file output target was identified on the log directive lines; inspect the Caddyfile manually for nested/multiline output blocks.'
        }
    }
} else {
    Write-Warning "Caddyfile not found: $Caddyfile"
}

foreach ($directory in @($LogDirectory, $DataDirectory)) {
    Write-Host ''
    Write-Host "=== $directory ==="
    if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
        Write-Warning 'Directory not found.'
        continue
    }

    Get-ChildItem -LiteralPath $directory -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '(?i)(\.log(?:\.\d+)?|runtime-errors)' } |
        Sort-Object Name |
        Select-Object Name,
            @{Name='CreatedUtc';Expression={$_.CreationTimeUtc.ToString('yyyy-MM-dd HH:mm:ss')}},
            @{Name='ModifiedUtc';Expression={$_.LastWriteTimeUtc.ToString('yyyy-MM-dd HH:mm:ss')}},
            @{Name='SizeMiB';Expression={[Math]::Round($_.Length / 1MB, 2)}} |
        Format-Table -AutoSize

    try {
        $acl = Get-Acl -LiteralPath $directory
        Write-Host "ACL owner: $($acl.Owner)"
        Write-Host 'Explicit access entries:'
        $acl.Access |
            Select-Object IdentityReference, FileSystemRights, AccessControlType, IsInherited |
            Format-Table -AutoSize
    } catch {
        Write-Warning "Could not read directory ACL: $($_.Exception.Message)"
    }
}

Write-Host ''
Write-Host '=== Backup retention ==='
Write-Warning 'NetAngels backup activation and retention are account-level settings; verify them in the provider control panel or with support. This local audit cannot inspect the provider account.'
