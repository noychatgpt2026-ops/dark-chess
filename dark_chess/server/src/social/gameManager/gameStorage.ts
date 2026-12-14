import { readFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ManagedGame } from "./gameManager";
import {
  withFileLock,
  writeJsonAtomically
} from "../../storage/jsonFile";

const dataDirectory = process.env.DARK_CHESS_DATA_DIR
  ? resolve(process.env.DARK_CHESS_DATA_DIR)
  : join(process.cwd(), "data");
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
