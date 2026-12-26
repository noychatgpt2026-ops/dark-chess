$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$clientFile = Join-Path $root 'dark_chess_app\lib\main.dart'
$flutter = 'C:\src\flutter\bin\flutter.bat'

if (-not (Test-Path $clientFile)) { throw "Не найден файл клиента: $clientFile" }
if (-not (Test-Path $flutter)) { throw "Не найден Flutter SDK: $flutter" }

$clientText = [System.IO.File]::ReadAllText($clientFile)
$match = [regex]::Match($clientText, '(?m)^const int appVersion = (\d+);')
if (-not $match.Success) { throw 'Не найдена константа appVersion в main.dart' }

$now = Get-Date
$previousTime = [datetime]::ParseExact($match.Groups[1].Value, 'yyMMddHHmm', [Globalization.CultureInfo]::InvariantCulture)
if ($now -le $previousTime) { $now = $previousTime.AddMinutes(1) }
$version = $now.ToString('yyMMddHHmm')
$clientText = [regex]::Replace($clientText, '(?m)^const int appVersion = \d+;', "const int appVersion = $version;", 1)

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($clientFile, $clientText, $utf8NoBom)
Write-Host "Версия клиента: $($version.Substring(0,6))_$($version.Substring(6))" -ForegroundColor Green

Push-Location (Join-Path $root 'dark_chess_app')
try {
    Write-Host 'Сборка веб-версии...' -ForegroundColor Cyan
    & $flutter build web --release --no-tree-shake-icons --dart-define=SERVER_WS_URL=wss://darkchess.duckdns.org
    if ($LASTEXITCODE -ne 0) { throw "Сборка Web завершилась с кодом $LASTEXITCODE" }

    Write-Host 'Сборка Android APK...' -ForegroundColor Cyan
    & $flutter build apk --release --no-tree-shake-icons --dart-define=SERVER_WS_URL=wss://darkchess.duckdns.org
    if ($LASTEXITCODE -ne 0) { throw "Сборка Android APK завершилась с кодом $LASTEXITCODE" }
}
finally { Pop-Location }

Write-Host 'Обе сборки готовы.' -ForegroundColor Green
Write-Host 'Web: dark_chess_app\build\web'
Write-Host 'Android APK: dark_chess_app\build\app\outputs\flutter-apk\app-release.apk'
Write-Host 'Скопируйте содержимое build\web в C:\dark-chess\www\dark_chess'
