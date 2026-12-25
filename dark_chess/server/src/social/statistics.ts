
import { readFile, mkdir } from "node:fs/promises";

import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";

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
  completedAt?: string;
}

export interface PlayerStatistics {
  userId: string;
  blitz: GameStatistics;
  correspondence: GameStatistics;
  ratingHistory: RatingChange[];
}

const statisticsFile = getDataFilePath("statistics.json");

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

/**
 * Загружает статистику нескольких игроков одним чтением файла.
 * Создаёт отсутствующие записи одной атомарной записью, а не отдельной
 * операцией чтения/записи для каждого игрока.
 */
export async function getStatisticsForUsers(
  userIds: string[]
): Promise<Map<string, PlayerStatistics>> {
  return withFileLock(statisticsFile, async () => {
    const all = await loadAll();
    const byUserId = new Map(all.map(item => [item.userId, item]));
    let changed = false;

    for (const userId of new Set(userIds)) {
      if (byUserId.has(userId)) continue;
      const stats = createEmptyStatistics(userId);
      all.push(stats);
      byUserId.set(userId, stats);
      changed = true;
    }

    if (changed) await saveAll(all);

    return new Map(
      userIds.map(userId => [userId, byUserId.get(userId)!])
    );
  });
}

export async function recordGameResult(
  userId: string,
  gameId: string,
  mode: GameMode,
  result: GameResult,
  ratingChange: number
): Promise<PlayerStatistics> {
  if (mode !== "blitz" && mode !== "correspondence") {
    throw new Error("Недопустимый режим партии.");
  }

  if (result !== "win" && result !== "loss" && result !== "draw") {
    throw new Error("Недопустимый результат партии.");
  }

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

    // Совместимость с записями статистики, созданными до появления истории рейтинга.
    stats.ratingHistory ??= [];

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


export async function recordHeadToHeadResult(
  whiteUserId: string,
  blackUserId: string,
  gameId: string,
  mode: GameMode,
  winner: "white" | "black" | null,
  completedAt = new Date().toISOString()
): Promise<{ whiteChange: number; blackChange: number }> {
  if (whiteUserId === blackUserId) {
    throw new Error("Участники партии должны быть разными.");
  }

  if (mode !== "blitz" && mode !== "correspondence") {
    throw new Error("Недопустимый режим партии.");
  }

  if (winner !== null && winner !== "white" && winner !== "black") {
    throw new Error("Недопустимый победитель партии.");
  }

  return withFileLock(statisticsFile, async () => {
    const all = await loadAll();

    const getOrCreate = (userId: string): PlayerStatistics => {
      let stats = all.find(item => item.userId === userId);
      if (!stats) {
        stats = createEmptyStatistics(userId);
        all.push(stats);
      }
      stats.ratingHistory ??= [];
      return stats;
    };

    const whiteStats = getOrCreate(whiteUserId);
    const blackStats = getOrCreate(blackUserId);
    const whiteExisting = whiteStats.ratingHistory.find(item => item.gameId === gameId);
    const blackExisting = blackStats.ratingHistory.find(item => item.gameId === gameId);

    if (whiteExisting && blackExisting) {
      return {
        whiteChange: whiteExisting.change,
        blackChange: blackExisting.change
      };
    }

    if (whiteExisting || blackExisting) {
      throw new Error(
        "Обнаружена частичная запись результата партии; автоматическая перезапись рейтинга остановлена."
      );
    }

    const whiteRating = whiteStats[mode].rating;
    const blackRating = blackStats[mode].rating;
    const expectedWhite = 1 / (
      1 + Math.pow(10, (blackRating - whiteRating) / 400)
    );
    const whiteScore = winner === "white" ? 1 : winner === "black" ? 0 : 0.5;
    const calculatedWhiteChange = Math.round(32 * (whiteScore - expectedWhite));
    const whiteChange = Math.max(0, whiteRating + calculatedWhiteChange) - whiteRating;
    const blackChange = Math.max(0, blackRating - whiteChange) - blackRating;

    const apply = (
      stats: PlayerStatistics,
      result: GameResult,
      change: number
    ): number => {
      const modeStats = stats[mode];
      const previousRating = modeStats.rating;
      modeStats.played++;
      if (result === "win") modeStats.wins++;
      else if (result === "loss") modeStats.losses++;
      else modeStats.draws++;
      modeStats.rating = Math.max(0, previousRating + change);
      const actualChange = modeStats.rating - previousRating;
      stats.ratingHistory.push({
        gameId,
        mode,
        result,
        change: actualChange,
        ratingAfter: modeStats.rating,
        playedAt: completedAt,
        completedAt
      });
      return actualChange;
    };

    const actualWhiteChange = apply(
      whiteStats,
      winner === null ? "draw" : winner === "white" ? "win" : "loss",
      whiteChange
    );
    const actualBlackChange = apply(
      blackStats,
      winner === null ? "draw" : winner === "black" ? "win" : "loss",
      blackChange
    );

    await saveAll(all);
    return {
      whiteChange: actualWhiteChange,
      blackChange: actualBlackChange
    };
  });
}
