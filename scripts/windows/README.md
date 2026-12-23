# Windows production supervision

These scripts add a Windows Task Scheduler based supervisor for the production
Node.js backend and Caddy reverse proxy. They do not change game data, application
code, the Flutter build, or the existing Caddyfile.

## Requirements

- Windows PowerShell 5.1; run installation as Administrator.
- Node.js 22 LTS available as node.exe in the system PATH.
- Backend dependencies installed in dark_chess\node_modules (npm ci).
- CADDY\caddy.exe and the production CADDY\Caddyfile present.
- The Caddyfile routes /health to 127.0.0.1:3000 and the public HTTPS endpoint
  https://darkchess.duckdns.org/health returns JSON with status: "ok".

## Install

From the repository root in an elevated PowerShell window:

    Set-ExecutionPolicy -Scope Process Bypass
    .\scripts\windows\Install-DarkChessTask.ps1 -Root C:\dark-chess

The installer registers (but does not start) the DarkChess-Production
scheduled task. It runs as SYSTEM at Windows startup and restarts the task
if the supervisor itself exits. The installer stores the current account's
APPDATA path so Caddy can reuse its existing certificate storage.

Important: Before manually starting the task, stop any Node.js or Caddy
instances currently running in interactive consoles. The installer deliberately
does not kill or restart a live production process. After confirming the task
is registered, a controlled handover can be performed:

    Start-ScheduledTask -TaskName DarkChess-Production
    Get-ScheduledTaskInfo -TaskName DarkChess-Production

For the first deployment, install the task and activate it during a planned
handover rather than allowing two copies to compete for ports 3000, 80, or 443.

## Monitoring

Supervisor logs are written to C:\dark-chess\logs:

- supervisor.log — process starts, health failures, and restart events.
- node.out.log / node.err.log — Node.js stdout/stderr.
- caddy.out.log / caddy.err.log — Caddy stdout/stderr.
- caddy-validate.log — validation output before each Caddy start.

The supervisor checks the backend directly every 10 seconds. Three consecutive
failed backend checks cause Node.js to be restarted. It also checks the public
HTTPS health endpoint; three failures while the backend itself is healthy cause
Caddy to be restarted. If either child process exits, it is restarted.

The backend data directory is explicitly set to dark_chess\data, preserving
the current production data location.

## Remove

To stop and remove the startup task:

    Stop-ScheduledTask -TaskName DarkChess-Production -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName DarkChess-Production -Confirm:$false

Removing the task does not delete application data, logs, certificates, or
the repository.
