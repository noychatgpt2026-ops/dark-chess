import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { registerFatalErrorDiagnostics } from "./fatalDiagnostics";

const testDirectory = mkdtempSync(join(tmpdir(), "dark-chess-fatal-diagnostics-"));
const logFilePath = join(testDirectory, "runtime-errors.log");

try {
  const registeredPath = registerFatalErrorDiagnostics(logFilePath);
  assert.equal(registeredPath, logFilePath);

  const simulatedError = new Error("fatal-diagnostics-test");
  process.emit("uncaughtExceptionMonitor", simulatedError, "uncaughtException");

  const log = readFileSync(logFilePath, "utf8");
  assert.match(log, /UNCAUGHT FATAL ERROR/);
  assert.match(log, /origin: uncaughtException/);
  assert.match(log, /fatal-diagnostics-test/);
  assert.match(log, /Error: fatal-diagnostics-test/);
  assert.match(log, /pid: \d+/);
  assert.match(log, /time: .*Z/);

  // The log is bounded: the previous file is retained as a single backup.
  writeFileSync(logFilePath, "x".repeat(5 * 1024 * 1024));
  process.emit(
    "uncaughtExceptionMonitor",
    new Error("rotation-test"),
    "uncaughtException"
  );

  const rotatedLogPath = `${logFilePath}.1`;
  assert.equal(existsSync(rotatedLogPath), true);
  assert.match(readFileSync(logFilePath, "utf8"), /rotation-test/);

  console.log("PASS: fatal exception diagnostics and log rotation");
} finally {
  rmSync(testDirectory, { recursive: true, force: true });
}
