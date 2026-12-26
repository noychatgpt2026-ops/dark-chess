# Windows production supervision

These scripts add a Windows Task Scheduler based supervisor for the production
Node.js backend and Caddy reverse proxy. They do not change game data, application
code, the Flutter build, or the existing Caddyfile.

## Requirements

- Windows PowerShell 5.1; run installation as Administrator.
- Node.js 22 LTS installed; the installer records the absolute node.exe path so
  the SYSTEM task does not depend on the interactive user's PATH.
- Backend dependencies installed in dark_chess\node_modules (npm ci).
- CADDY\caddy.exe and the production CADDY\Caddyfile present.
- The Caddy admin API is available on its local default address
  http://127.0.0.1:2019/config/.
- The Caddyfile routes /health to 127.0.0.1:3000 and the public endpoint
  https://darkchess.duckdns.org/health returns JSON with status: "ok".

## Install

From the repository root in an elevated PowerShell window:

    Set-ExecutionPolicy -Scope Process Bypass
    .\scripts\windows\Install-DarkChessTask.ps1 -Root C:\dark-chess

The installer registers (but does not start) the DarkChess-Production
scheduled task. It runs as SYSTEM at Windows startup and restarts the task
if the supervisor itself exits. The installer stores the current account's
APPDATA path so Caddy can reuse its existing certificate storage, and the
absolute path to node.exe so startup does not depend on SYSTEM's PATH.

The installer does not stop or replace live production processes. For a
controlled first handover, stop the interactive Node.js and Caddy processes
during a planned maintenance window, then start the task:

    Start-ScheduledTask -TaskName DarkChess-Production
    Get-ScheduledTaskInfo -TaskName DarkChess-Production

The supervisor adopts already-running matching Node.js/Caddy processes rather
than blindly starting duplicates. Adopted processes are not terminated when
the supervisor exits. If the supervisor itself is restarted, it can rediscover
and adopt the existing processes.

## Monitoring

Supervisor logs are written to C:\dark-chess\logs:

- supervisor.log — process starts, health failures, and restart events.
- node.out.log / node.err.log — Node.js stdout/stderr.
- caddy.out.log / caddy.err.log — Caddy stdout/stderr.
- caddy-validate.log — validation output before each Caddy start.

The supervisor checks the backend directly every 10 seconds. Three consecutive
failed backend checks cause Node.js to be restarted. It monitors the Caddy
process and its local admin API; public DNS/Internet failures are logged but do
not trigger a Caddy restart. This avoids restart loops during external network
outages. Log files are rotated at 10 MB, retaining the current and one previous
file for the supervisor and child stdout/stderr logs.

The supervisor log rotates at 10 MB, retaining one previous file. Child stdout/stderr
logs are checked and rolled aside at process launch if they exceed 10 MB; an active
child log can grow beyond that threshold until the process is restarted. The next
launch starts a fresh current log.

The backend data directory remains dark_chess\data.

## Remove

    Stop-ScheduledTask -TaskName DarkChess-Production -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName DarkChess-Production -Confirm:$false

Removing the task does not delete application data, logs, certificates, or
the repository.
