$ErrorActionPreference = 'Stop'

$supervisorPath = Join-Path $PSScriptRoot 'Run-DarkChessSupervisor.ps1'
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    $supervisorPath,
    [ref]$tokens,
    [ref]$parseErrors
)
if ($parseErrors.Count -gt 0) {
    throw "Supervisor script has parse errors: $($parseErrors -join '; ')"
}

$functionAst = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -eq 'Remove-ExpiredManagedLogs'
}, $true)
if ($null -eq $functionAst) {
    throw 'Remove-ExpiredManagedLogs function was not found.'
}

$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("dark-chess-log-retention-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
$script:LogDirectory = $testRoot
$script:LogRetentionDays = 90
$script:ManagedLogNames = @('old-created.log', 'invalid-created.log', 'recent-created.log')
$script:SupervisorLogMessages = [System.Collections.Generic.List[string]]::new()

function Write-SupervisorLog([string]$Message) {
    $script:SupervisorLogMessages.Add($Message)
}

try {
    . ([scriptblock]::Create($functionAst.Extent.Text))

    $cutoff = [DateTime]::UtcNow.AddDays(-90)
    $old = $cutoff.AddDays(-2)
    $recent = [DateTime]::UtcNow

    $oldCreated = Join-Path $testRoot 'old-created.log'
    'old creation timestamp' | Set-Content -LiteralPath $oldCreated
    [System.IO.File]::SetCreationTimeUtc($oldCreated, $old)
    [System.IO.File]::SetLastWriteTimeUtc($oldCreated, $recent)

    $invalidCreated = Join-Path $testRoot 'invalid-created.log'
    'invalid creation timestamp' | Set-Content -LiteralPath $invalidCreated
    [System.IO.File]::SetCreationTimeUtc($invalidCreated, [DateTime]::new(1960, 1, 1, 0, 0, 0, [DateTimeKind]::Utc))
    [System.IO.File]::SetLastWriteTimeUtc($invalidCreated, $old)

    $recentCreated = Join-Path $testRoot 'recent-created.log'
    'recent creation timestamp' | Set-Content -LiteralPath $recentCreated
    [System.IO.File]::SetCreationTimeUtc($recentCreated, $recent)
    [System.IO.File]::SetLastWriteTimeUtc($recentCreated, $old)

    $invalidInfo = Get-Item -LiteralPath $invalidCreated
    $unixEpoch = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
    if ($invalidInfo.CreationTimeUtc -ge $unixEpoch) {
        throw 'Test filesystem did not preserve the pre-1970 sentinel creation timestamp.'
    }

    $removed = Remove-ExpiredManagedLogs
    if ($removed -ne 2) {
        throw "Expected two expired logs to be removed; actual count: $removed"
    }
    if (Test-Path -LiteralPath $oldCreated) {
        throw 'A file with a valid old creation time was not removed.'
    }
    if (Test-Path -LiteralPath $invalidCreated) {
        throw 'A file with an invalid creation time and old modification time was not removed.'
    }
    if (-not (Test-Path -LiteralPath $recentCreated)) {
        throw 'A file with a valid recent creation time was incorrectly removed.'
    }

    Write-Host 'PASS: valid creation time is preferred.'
    Write-Host 'PASS: pre-1970 creation-time sentinel falls back to LastWriteTimeUtc.'
    Write-Host 'PASS: recent files are retained even when LastWriteTimeUtc is old.'
} finally {
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}
