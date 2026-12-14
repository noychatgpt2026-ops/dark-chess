
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export type GameMode = "blitz" | "correspondence";
export type GameResult = "win" | "loss" | "draw";

export interface GameStatistics {
  played: number;
  wins: number;
  losses: number;
  draws: number;
  rating: number;
}

export interface RatingChange {
  gameId: string;
  mode: GameMode;
  result: GameResult;
  change: number;
  ratingAfter: number;
  playedAt: string;
}

export interface PlayerStatistics {
  userId: string;
  blitz: GameStatistics;
  correspondence: GameStatistics;
  ratingHistory: RatingChange[];
}

const dataDirectory = join(process.cwd(), "data");
const statisticsFile = join(dataDirectory, "statistics.json");

const INITIAL_RATING = 1200;

function createEmptyStatistics(
  userId: string
): PlayerStatistics {
  return {
    userId,
    blitz: {
      played: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      rating: INITIAL_RATING
    },
    correspondence: {
      played: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      rating: INITIAL_RATING
    },
    ratingHistory: []
  };
}

async function loadAll(): Promise<PlayerStatistics[]> {
  await mkdir(dataDirectory, { recursive: true });

  try {
    const content = await readFile(
      statisticsFile,
      "utf8"
    );

    const data: unknown = JSON.parse(content);

    if (!Array.isArray(data)) {
      throw new Error("Некорректный файл статистики.");
    }

    return data as PlayerStatistics[];
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return [];
    }

    throw error;
  }
}

async function saveAll(
  data: PlayerStatistics[]
): Promise<void> {
  await writeJsonAtomically(statisticsFile, data);
}

export async function getStatistics(
  userId: string
): Promise<PlayerStatistics> {
  return withFileLock(statisticsFile, async () => {
    const all = await loadAll();

    let stats = all.find(
      item => item.userId === userId
    );

    if (!stats) {
      stats = createEmptyStatistics(userId);
      all.push(stats);

      await saveAll(all);
    }

    return stats;
  });
}

export async function recordGameResult(
  userId: string,
  gameId: string,
  mode: GameMode,
  result: GameResult,
  ratingChange: number
): Promise<PlayerStatistics> {
  if (!Number.isInteger(ratingChange)) {
    throw new Error(
      "Изменение рейтинга должно быть целым числом."
    );
  }

  return withFileLock(statisticsFile, async () => {
    const all = await loadAll();

    let stats = all.find(
      item => item.userId === userId
    );

    if (!stats) {
      stats = createEmptyStatistics(userId);
      all.push(stats);
    }

    if (
      stats.ratingHistory.some(
        item => item.gameId === gameId
      )
    ) {
      throw new Error(
        "Результат этой партии уже записан."
      );
    }

    const modeStats = stats[mode];

    modeStats.played++;

    if (result === "win") {
      modeStats.wins++;
    } else if (result === "loss") {
      modeStats.losses++;
    } else {
      modeStats.draws++;
    }

    const previousRating = modeStats.rating;

    modeStats.rating = Math.max(
      0,
      previousRating + ratingChange
    );

    const actualChange =
      modeStats.rating - previousRating;

    stats.ratingHistory.push({
      gameId,
      mode,
      result,
      change: actualChange,
      ratingAfter: modeStats.rating,
      playedAt: new Date().toISOString()
    });

    await saveAll(all);

    return stats;
  });
}
