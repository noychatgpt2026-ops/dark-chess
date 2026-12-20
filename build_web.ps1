$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$clientFile = Join-Path $root 'dark_chess_app\lib\main.dart'
$serverFile = Join-Path $root 'dark_chess\server.ts'
$flutter = 'C:\src\flutter\bin\flutter.bat'

if (-not (Test-Path $clientFile)) { throw "Не найден файл клиента: $clientFile" }
if (-not (Test-Path $serverFile)) { throw "Не найден файл сервера: $serverFile" }
if (-not (Test-Path $flutter)) { throw "Не найден Flutter SDK: $flutter" }

$clientText = [System.IO.File]::ReadAllText($clientFile)
$match = [regex]::Match($clientText, '(?m)^const int appVersion = (\d+);')
if (-not $match.Success) { throw 'Не найдена константа appVersion в main.dart' }

$now = Get-Date
$previousText = $match.Groups[1].Value
$previousTime = [datetime]::ParseExact(
    $previousText,
    'yyMMddHHmm',
    [Globalization.CultureInfo]::InvariantCulture
)

# Если сборка запускается повторно в ту же минуту, всё равно выдаём новый номер.
if ($now -le $previousTime) {
    $now = $previousTime.AddMinutes(1)
}

$version = $now.ToString('yyMMddHHmm')
$clientText = [regex]::Replace(
    $clientText,
    '(?m)^const int appVersion = \d+;',
    "const int appVersion = $version;",
    1
)

$serverText = [System.IO.File]::ReadAllText($serverFile)
if (-not [regex]::IsMatch($serverText, '(?m)^const Версия = \d+;')) {
    throw 'Не найдена константа Версия в server.ts'
}
$serverText = [regex]::Replace(
    $serverText,
    '(?m)^const Версия = \d+;',
    "const Версия = $version;",
    1
)

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($clientFile, $clientText, $utf8NoBom)
[System.IO.File]::WriteAllText($serverFile, $serverText, $utf8NoBom)

Write-Host "Версия сборки: $($version.Substring(0,6))_$($version.Substring(6))" -ForegroundColor Green

Push-Location (Join-Path $root 'dark_chess_app')
try {
    & $flutter build web --release --no-tree-shake-icons --dart-define=SERVER_WS_URL=wss://darkchess.duckdns.org
    if ($LASTEXITCODE -ne 0) {
        throw "Flutter завершился с кодом $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}

Write-Host 'Веб-сборка готова: dark_chess_app\build\web' -ForegroundColor Green
Write-Host 'Скопируйте содержимое build\web в C:\dark-chess\www\dark_chess'
