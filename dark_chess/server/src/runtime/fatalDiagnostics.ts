import {
  appendFileSync,
  mkdirSync,
  renameSync,
  statSync,
  unlinkSync
} from "node:fs";
import { dirname, join } from "node:path";

import { dataDirectory } from "../storage/dataDirectory";

const MAX_LOG_BYTES = 5 * 1024 * 1024;
export const FATAL_LOG_RETENTION_DAYS = 90;
const RETENTION_MS = FATAL_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const logFilePath = join(dataDirectory, "runtime-errors.log");

let registered = false;

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return [
      `${error.name}: ${error.message}`,
      error.stack ?? "(stack trace unavailable)"
    ].join("\n");
  }

  return String(error);
}

/**
 * Remove the current fatal log or its single rotated copy when its last
 * modification is older than the retention window. A recently appended file
 * receives a fresh mtime and therefore remains available.
 */
export function pruneExpiredFatalLogs(
  filePath = logFilePath,
  now = Date.now(),
  retentionMs = RETENTION_MS
): number {
  let removed = 0;
  const cutoff = now - retentionMs;

  for (const candidate of [filePath, `${filePath}.1`]) {
    try {
      const stats = statSync(candidate);
      const createdAt = stats.birthtimeMs > 0
        ? Math.min(stats.birthtimeMs, stats.mtimeMs)
        : stats.mtimeMs;
      if (createdAt >= cutoff) continue;
      unlinkSync(candidate);
      removed++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  return removed;
}

function rotateLogIfNeeded(filePath: string): void {
  try {
    if (statSync(filePath).size < MAX_LOG_BYTES) {
      return;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }

  const previousLogPath = `${filePath}.1`;

  try {
    unlinkSync(previousLogPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  renameSync(filePath, previousLogPath);
}

/**
 * Records fatal exceptions without changing Node.js's default crash behavior.
 *
 * uncaughtExceptionMonitor runs before the default uncaught-exception handler
 * and does not keep the process alive. With Node's default rejection mode,
 * unhandled rejections that become uncaught exceptions are recorded too.
 */
export function registerFatalErrorDiagnostics(
  filePath = logFilePath
): string {
  if (registered) {
    return filePath;
  }

  registered = true;

  const prune = (): void => {
    try {
      pruneExpiredFatalLogs(filePath);
    } catch (error) {
      // Retention maintenance must never interfere with server availability.
      try {
        process.stderr.write(
          `Failed to prune expired fatal logs: ${formatError(error)}\n`
        );
      } catch {
        // Ignore diagnostic failure.
      }
    }
  };

  prune();
  const pruneTimer = setInterval(prune, PRUNE_INTERVAL_MS);
  pruneTimer.unref();

  process.on("uncaughtExceptionMonitor", (error, origin) => {
    const entry = [
      "",
      "========== UNCAUGHT FATAL ERROR ==========",
      `time: ${new Date().toISOString()}`,
      `pid: ${process.pid}`,
      `origin: ${origin}`,
      formatError(error),
      "==========================================",
      ""
    ].join("\n");

    try {
      mkdirSync(dirname(filePath), { recursive: true });
      // Prune before writing so an expired file cannot be kept indefinitely
      // merely because the server has no further fatal events.
      pruneExpiredFatalLogs(filePath);
      rotateLogIfNeeded(filePath);
      appendFileSync(filePath, entry, {
        encoding: "utf8",
        flag: "a"
      });
    } catch (writeError) {
      // Logging must never replace or suppress the original fatal exception.
      try {
        process.stderr.write(
          `Failed to write fatal diagnostics to ${filePath}: ${formatError(writeError)}\n`
        );
        process.stderr.write(entry);
      } catch {
        // Preserve Node.js's default fatal-exception handling.
      }
    }
  });

  return filePath;
}
