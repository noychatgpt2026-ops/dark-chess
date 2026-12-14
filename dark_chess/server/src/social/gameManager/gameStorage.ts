import {
  readFile,
  writeFile,
  mkdir,
  rename
} from "node:fs/promises";

import { join } from "node:path";
import type { ManagedGame } from "./gameManager";

const dataDirectory = join(process.cwd(), "data");
const gamesFile = join(dataDirectory, "active-games.json");
const temporaryFile = join(dataDirectory, "active-games.tmp");

let saveQueue: Promise<void> = Promise.resolve();

export async function loadActiveGames(): Promise<ManagedGame[]> {
  try {
    const content = await readFile(gamesFile, "utf8");
    const games = JSON.parse(content);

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

    const content = JSON.stringify(games, null, 2);

    await writeFile(temporaryFile, content, "utf8");
    await rename(temporaryFile, gamesFile);
  };

  const result = saveQueue.then(operation, operation);

  saveQueue = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}
