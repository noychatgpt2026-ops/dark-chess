
import {
  mkdir,
  writeFile,
  rename,
  unlink
} from "node:fs/promises";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

// Очереди независимы для каждого файла.
const fileQueues = new Map<string, Promise<void>>();

export async function withFileLock<T>(
  filePath: string,
  operation: () => Promise<T>
): Promise<T> {
  const key = resolve(filePath);

  const previous = fileQueues.get(key) ?? Promise.resolve();

  let release!: () => void;

  const current = new Promise<void>(resolvePromise => {
    release = resolvePromise;
  });

  const queued = previous.then(
    () => current,
    () => current
  );

  fileQueues.set(key, queued);

  await previous.catch(() => undefined);

  try {
    return await operation();
  } finally {
    release();

    if (fileQueues.get(key) === queued) {
      fileQueues.delete(key);
    }
  }
}

// Запись через уникальный временный файл.
// Читатель увидит либо старый, либо новый JSON,
// но не частично записанный файл.
export async function writeJsonAtomically(
  filePath: string,
  data: unknown
): Promise<void> {
  const directory = dirname(filePath);

  await mkdir(directory, { recursive: true });

  const temporaryFile =
    `${filePath}.${process.pid}.${randomUUID()}.tmp`;

  try {
    await writeFile(
      temporaryFile,
      JSON.stringify(data, null, 2),
      {
        encoding: "utf8",
        flag: "wx"
      }
    );

    await rename(temporaryFile, filePath);
  } catch (error) {
    await unlink(temporaryFile).catch(() => undefined);
    throw error;
  }
}
