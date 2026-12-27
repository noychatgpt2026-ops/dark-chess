import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FATAL_LOG_RETENTION_DAYS, pruneExpiredFatalLogs, registerFatalErrorDiagnostics } from "./fatalDiagnostics";

const testDirectory = mkdtempSync(join(tmpdir(), "dark-chess-fatal-diagnostics-"));
const logFilePath = join(testDirectory, "runtime-errors.log");

try {
  assert.equal(FATAL_LOG_RETENTION_DAYS, 90);
  assert.equal(registerFatalErrorDiagnostics(logFilePath), logFilePath);

  process.emit("uncaughtExceptionMonitor", new Error("fatal-diagnostics-test"), "uncaughtException");
  const log = readFileSync(logFilePath, "utf8");
  assert.match(log, /UNCAUGHT FATAL ERROR/);
  assert.match(log, /origin: uncaughtException/);
  assert.match(log, /fatal-diagnostics-test/);
  assert.match(log, /Error: fatal-diagnostics-test/);
  assert.match(log, /pid: \d+/);
  assert.match(log, /time: .*Z/);

  writeFileSync(logFilePath, "x".repeat(5 * 1024 * 1024));
  process.emit("uncaughtExceptionMonitor", new Error("rotation-test"), "uncaughtException");
  const rotatedLogPath = `${logFilePath}.1`;
  assert.equal(existsSync(rotatedLogPath), true);
  assert.match(readFileSync(logFilePath, "utf8"), /rotation-test/);

  const oldTime = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000);
  utimesSync(rotatedLogPath, oldTime, oldTime);
  assert.equal(pruneExpiredFatalLogs(logFilePath), 1);
  assert.equal(existsSync(rotatedLogPath), false);
  assert.equal(existsSync(logFilePath), true);

  utimesSync(logFilePath, oldTime, oldTime);
  assert.equal(pruneExpiredFatalLogs(logFilePath), 1);
  assert.equal(existsSync(logFilePath), false);

  console.log("PASS: fatal exception diagnostics, size rotation and 90-day expiry");
} finally {
  rmSync(testDirectory, { recursive: true, force: true });
}
