import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { ManagedGame } from "./gameManager";
import { dataDirectory } from "../../storage/dataDirectory";

import {
  withFileLock,
  writeJsonAtomically
} from "../../storage/jsonFile";

const gamesFile = join(dataDirectory, "active-games.json");

let saveQueue: Promise<void> = Promise.resolve();

export async function loadActiveGames(): Promise<ManagedGame[]> {
  try {
    const content = await readFile(gamesFile, "utf8");
    const games: unknown = JSON.parse(content);

    if (!Array.isArray(games)) {
      throw new Error("Некорректный формат файла активных партий.");
    }

    return games as ManagedGame[];
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return [];
    }

    throw error;
  }
}

export function saveActiveGames(
  games: ManagedGame[]
): Promise<void> {
  const operation = async (): Promise<void> => {
    await mkdir(dataDirectory, { recursive: true });

    await withFileLock(gamesFile, async () => {
      await writeJsonAtomically(gamesFile, games);
    });
  };

  const result = saveQueue.then(operation, operation);

  saveQueue = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}
