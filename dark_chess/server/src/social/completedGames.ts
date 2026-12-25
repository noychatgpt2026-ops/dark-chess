
import { readFile, mkdir } from "node:fs/promises";
import type { GameState } from "../engine/game";
import type { GameMode } from "./statistics";
import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export interface CompletedGame {
  id: string;
  mode: GameMode;
  whitePlayerId: string;
  blackPlayerId: string;
  whiteNickname: string;
  blackNickname: string;
  winnerId: string | null;
  result: "white_win" | "black_win" | "draw";
  completionReason?:
    | "king_captured"
    | "resignation"
    | "draw_agreed"
    | "timeout";
  createdAt?: string;
  startedAt: string;
  completedAt: string;
  finalGame: GameState;
  clock?: {
    whiteTimeRemainingMs: number;
    blackTimeRemainingMs: number;
    currentTurn: "white" | "black";
    isRunning: boolean;
    serverTime: string;
  };
  movesCount: number;
  lastMoveAtByPlayer?: Record<string, string | null>;
}

const completedGamesFile = getDataFilePath("completed-games.json");

async function loadGames(): Promise<CompletedGame[]> {
  await mkdir(dataDirectory, { recursive: true });

  try {
    const content = await readFile(completedGamesFile, "utf8");
    const games: unknown = JSON.parse(content);

    if (!Array.isArray(games)) {
      throw new Error("Некорректный файл завершённых партий.");
    }

    return games as CompletedGame[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveGames(games: CompletedGame[]): Promise<void> {
  await writeJsonAtomically(completedGamesFile, games);
}

export async function saveCompletedGame(
  game: CompletedGame
): Promise<void> {
  await withFileLock(completedGamesFile, async () => {
    const games = await loadGames();

    if (games.some(item => item.id === game.id)) {
      throw new Error("Эта партия уже сохранена.");
    }

    games.push(game);
    await saveGames(games);
  });
}

export async function getAllCompletedGames(): Promise<CompletedGame[]> {
  return loadGames();
}

export async function getCompletedGame(
  gameId: string
): Promise<CompletedGame | null> {
  const games = await loadGames();

  return games.find(game => game.id === gameId) ?? null;
}

export async function getPlayerGames(
  userId: string
): Promise<CompletedGame[]> {
  const games = await loadGames();

  return games
    .filter(game =>
      game.whitePlayerId === userId ||
      game.blackPlayerId === userId
    )
    .sort((a, b) =>
      b.completedAt.localeCompare(a.completedAt)
    );
}
