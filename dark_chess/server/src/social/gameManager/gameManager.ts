
import { randomUUID } from "node:crypto";

import {
  createGame,
  GameState
} from "../../engine/game";

import { Color } from "../../engine/board";
import { GameMode } from "../statistics";

import {
  loadActiveGames,
  saveActiveGames
} from "./gameStorage";

export type GameCompletionReason =
  | "king_captured"
  | "resignation"
  | "draw_agreed"
  | "timeout";

export interface ManagedGame {
  id: string;
  mode: GameMode;
  duration: number;

  whitePlayerId: string;
  blackPlayerId: string;

  whiteNickname: string;
  blackNickname: string;

  state: GameState;

  createdAt: string;
  isActive: boolean;
  startedAt: string | null;
  completedAt: string | null;
  completionReason: GameCompletionReason | null;
  drawOfferBy: Color | null;

  whiteTimeRemainingMs: number;
  blackTimeRemainingMs: number;
  turnStartedAt: string | null;
  lastMoveAtByPlayer?: Record<string, string | null>;
}

export interface ManagedGameClock {
  whiteTimeRemainingMs: number;
  blackTimeRemainingMs: number;
  currentTurn: Color;
  isRunning: boolean;
  serverTime: string;
}

function validateGameSettings(mode: GameMode, duration: number): void {
  if (mode !== "blitz" && mode !== "correspondence") {
    throw new Error("Недопустимый режим партии.");
  }

  const allowedDurations = mode === "blitz"
    ? [5, 10, 15]
    : [1, 3, 5, 10, 15, 30];

  if (!Number.isInteger(duration) || !allowedDurations.includes(duration)) {
    throw new Error("Недопустимая продолжительность партии.");
  }
}

function durationToMilliseconds(mode: GameMode, duration: number): number {
  return duration * (mode === "blitz" ? 60_000 : 86_400_000);
}

// Начальная позиция занимает history[0], затем по одному элементу на ход.
export const MIN_MOVES_PER_PLAYER_TO_START_CLOCKS = 1;
export const MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION = 2;

export function hasEachPlayerMadeAtLeastMoves(
  game: Pick<ManagedGame, "state">,
  movesPerPlayer: number
): boolean {
  return game.state.history.length >= 1 + movesPerPlayer * 2;
}

function getClockValues(game: ManagedGame, now: number) {
  let white = game.whiteTimeRemainingMs;
  let black = game.blackTimeRemainingMs;

  if (game.isActive && !game.completedAt && !game.state.winner && game.turnStartedAt) {
    const started = Date.parse(game.turnStartedAt);
    const elapsed = Number.isFinite(started) ? Math.max(0, now - started) : 0;

    if (game.state.currentTurn === "white") {
      white = Math.max(0, white - elapsed);
    } else {
      black = Math.max(0, black - elapsed);
    }
  }

  return {
    whiteTimeRemainingMs: Math.max(0, white),
    blackTimeRemainingMs: Math.max(0, black)
  };
}

const games = new Map<string, ManagedGame>();

let initialized = false;
let mutationQueue: Promise<void> = Promise.resolve();

function withMutationLock<T>(
  operation: () => Promise<T>
): Promise<T> {
  const result = mutationQueue.then(operation, operation);

  mutationQueue = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}

async function persistGames(): Promise<void> {
  await saveActiveGames(Array.from(games.values()));
}

export async function initializeGameManager(): Promise<void> {
  await withMutationLock(async () => {
    if (initialized) return;

    const savedGames = await loadActiveGames();

    games.clear();

    for (const savedGame of savedGames) {
      // Завершённые партии временно сохраняем в менеджере: сервер
      // повторно завершит архивирование/запись статистики при старте.
      // После этого они не восстанавливаются как активные подключения.

      // Совместимость с партиями, сохранёнными старой версией.
      const legacyGame = savedGame as ManagedGame & {
        createdAt?: string;
        draftExpiresAt?: string;
        isActive?: boolean;
      };

      const createdAt =
        legacyGame.createdAt ??
        legacyGame.startedAt ??
        new Date().toISOString();

      const isActive =
        legacyGame.isActive === true ||
        hasEachPlayerMadeAtLeastMoves(
          legacyGame,
          MIN_MOVES_PER_PLAYER_TO_START_CLOCKS
        );

      const durationMs = durationToMilliseconds(
        legacyGame.mode,
        legacyGame.duration
      );

      // Не допускаем зависания часов из-за повреждённой даты или остатка времени.
      const savedTurnStartedAt =
        typeof legacyGame.turnStartedAt === "string" &&
        Number.isFinite(Date.parse(legacyGame.turnStartedAt))
          ? legacyGame.turnStartedAt
          : null;

      // Сохраняем остаток времени текущего хода и для блица, и для
      // заочной партии. Время продолжает идти от turnStartedAt даже
      // пока сервер перезапущен; перезапуск не должен давать новый срок.
      // Некорректные значения старого/повреждённого сохранения исправляем.
      const restoredWhiteTime =
        typeof legacyGame.whiteTimeRemainingMs === "number" &&
        Number.isFinite(legacyGame.whiteTimeRemainingMs) &&
        legacyGame.whiteTimeRemainingMs >= 0
          ? legacyGame.whiteTimeRemainingMs
          : durationMs;

      const restoredBlackTime =
        typeof legacyGame.blackTimeRemainingMs === "number" &&
        Number.isFinite(legacyGame.blackTimeRemainingMs) &&
        legacyGame.blackTimeRemainingMs >= 0
          ? legacyGame.blackTimeRemainingMs
          : durationMs;

      // Убираем устаревшее поле срока жизни из сохранений предыдущих версий.
      const {
        draftExpiresAt: legacyDraftExpiresAt,
        ...savedGameWithoutDraftExpiry
      } = legacyGame;
      void legacyDraftExpiresAt;

      const game: ManagedGame = {
        ...savedGameWithoutDraftExpiry,
        createdAt,
        isActive,
        startedAt: isActive
          ? legacyGame.startedAt ?? new Date().toISOString()
          : null,
        completionReason:
          legacyGame.completionReason ??
          (legacyGame.completedAt
            ? (legacyGame.state?.winner ? "king_captured" : null)
            : null),
        drawOfferBy: legacyGame.drawOfferBy ?? null,
        whiteTimeRemainingMs: restoredWhiteTime,
        blackTimeRemainingMs: restoredBlackTime,
        turnStartedAt: isActive
          ? savedTurnStartedAt ?? new Date().toISOString()
          : null,
        lastMoveAtByPlayer: legacyGame.lastMoveAtByPlayer ?? {}
      };

      games.set(game.id, game);
    }

    initialized = true;

    await persistGames();
  });
}

export async function createManagedGame(
  whitePlayerId: string,
  blackPlayerId: string,
  whiteNickname: string,
  blackNickname: string,
  mode: GameMode,
  duration: number
): Promise<ManagedGame> {
  return withMutationLock(async () => {
    if (!initialized) {
      throw new Error("Менеджер партий не инициализирован.");
    }

    validateGameSettings(mode, duration);

    if (whitePlayerId === blackPlayerId) {
      throw new Error("Нельзя играть самому с собой.");
    }

    const now = new Date().toISOString();
    const id = randomUUID();

    const game: ManagedGame = {
      id,
      mode,
      duration,
      whitePlayerId,
      blackPlayerId,
      whiteNickname,
      blackNickname,
      state: createGame(),
      createdAt: now,
      isActive: false,
      startedAt: null,
      completedAt: null,
      completionReason: null,
      drawOfferBy: null,
      whiteTimeRemainingMs: durationToMilliseconds(mode, duration),
      blackTimeRemainingMs: durationToMilliseconds(mode, duration),
      turnStartedAt: null,
      lastMoveAtByPlayer: {}
    };

    games.set(id, game);

    try {
      await persistGames();
    } catch (error) {
      games.delete(id);
      throw error;
    }

    return game;
  });
}

/** Активирует игровые часы после первого хода каждого игрока. */
export async function activateManagedGame(
  gameId: string
): Promise<ManagedGame | null> {
  return withMutationLock(async () => {
    const game = games.get(gameId);

    if (!game || game.completedAt || game.isActive) {
      return game ?? null;
    }

    if (!hasEachPlayerMadeAtLeastMoves(game, MIN_MOVES_PER_PLAYER_TO_START_CLOCKS)) {
      return game;
    }

    const now = new Date().toISOString();
    game.isActive = true;
    game.startedAt = now;
    game.turnStartedAt = now;

    await persistGames();

    return game;
  });
}

export function getManagedGameClock(
  gameId: string,
  now = Date.now()
): ManagedGameClock | null {
  const game = games.get(gameId);
  if (!game) return null;

  return {
    ...getClockValues(game, now),
    currentTurn: game.state.currentTurn,
    isRunning:
      game.isActive &&
      !game.completedAt &&
      !game.state.winner &&
      game.turnStartedAt !== null,
    serverTime: new Date(now).toISOString()
  };
}

/**
 * Списывает время завершившегося хода и запускает часы следующего игрока.
 * Вызывается только после принятого сервером хода.
 */
export async function advanceManagedGameClock(
  gameId: string,
  moverColor: Color,
  moveReceivedAt = Date.now(),
  nextTurnStartedAt = moveReceivedAt
): Promise<ManagedGame | null> {
  return withMutationLock(async () => {
    const game = games.get(gameId);
    if (!game || !game.isActive || game.completedAt) {
      return game ?? null;
    }

    const started = game.turnStartedAt
      ? Date.parse(game.turnStartedAt)
      : moveReceivedAt;
    const elapsed = Number.isFinite(started)
      ? Math.max(0, moveReceivedAt - started)
      : 0;

    if (game.mode === "correspondence") {
      // В заочном режиме duration — лимит на один ход для каждого игрока.
      // После принятого хода обоим игрокам доступен полный лимит их следующего хода.
      game.whiteTimeRemainingMs = durationToMilliseconds(
        game.mode,
        game.duration
      );
      game.blackTimeRemainingMs = durationToMilliseconds(
        game.mode,
        game.duration
      );
    } else if (moverColor === "white") {
      game.whiteTimeRemainingMs = Math.max(
        0,
        game.whiteTimeRemainingMs - elapsed
      );
    } else {
      game.blackTimeRemainingMs = Math.max(
        0,
        game.blackTimeRemainingMs - elapsed
      );
    }

    // При взятии короля ход завершает партию, а не передаёт очередь.
    // Время последнего хода всё равно должно быть списано.
    game.turnStartedAt = game.state.winner
      ? null
      : new Date(nextTurnStartedAt).toISOString();
    await persistGames();
    return game;
  });
}

/**
 * Проверяет истечение времени независимо от подключения игроков.
 * При флаге победителем становится соперник текущего игрока.
 */
export async function recordManagedGameMove(
  gameId: string,
  moverColor: Color,
  movedAt = new Date().toISOString()
): Promise<ManagedGame | null> {
  return withMutationLock(async () => {
    const game = games.get(gameId);
    if (!game) return null;

    const playerId = moverColor === "white"
      ? game.whitePlayerId
      : game.blackPlayerId;
    game.lastMoveAtByPlayer = {
      ...(game.lastMoveAtByPlayer ?? {}),
      [playerId]: movedAt
    };
    await persistGames();
    return game;
  });
}

export async function expireManagedGameIfNeeded(
  gameId: string,
  now = Date.now()
): Promise<boolean> {
  return withMutationLock(async () => {
    const game = games.get(gameId);
    if (
      !game ||
      !game.isActive ||
      game.completedAt ||
      game.state.winner ||
      !game.turnStartedAt
    ) {
      return false;
    }

    const started = Date.parse(game.turnStartedAt);
    const elapsed = Number.isFinite(started)
      ? Math.max(0, now - started)
      : 0;
    const remaining = game.state.currentTurn === "white"
      ? game.whiteTimeRemainingMs
      : game.blackTimeRemainingMs;

    if (elapsed < remaining) return false;

    if (game.state.currentTurn === "white") {
      game.whiteTimeRemainingMs = 0;
      game.state.winner = "black";
    } else {
      game.blackTimeRemainingMs = 0;
      game.state.winner = "white";
    }

    // Флаг по времени тоже завершает партию вне обычного хода.
    const finalHistoryEntry = game.state.history.at(-1);
    if (finalHistoryEntry) {
      finalHistoryEntry.winner = game.state.winner;
    }

    game.turnStartedAt = null;
    game.completedAt = new Date(now).toISOString();
    game.completionReason = "timeout";
    game.drawOfferBy = null;
    await persistGames();
    return true;
  });
}

export function getManagedGame(
  gameId: string
): ManagedGame | null {
  return games.get(gameId) ?? null;
}

export function getPlayerManagedGames(
  userId: string
): ManagedGame[] {
  return Array.from(games.values()).filter(game =>
    !game.completedAt &&
    (game.whitePlayerId === userId ||
      game.blackPlayerId === userId)
  );
}

export function getPlayerColor(
  game: ManagedGame,
  userId: string
): Color | null {
  if (game.whitePlayerId === userId) return "white";
  if (game.blackPlayerId === userId) return "black";

  return null;
}

export async function completeManagedGame(
  gameId: string,
  reason: GameCompletionReason = "king_captured"
): Promise<ManagedGame | null> {
  return withMutationLock(async () => {
    const game = games.get(gameId);

    if (!game || !game.state.winner) {
      return null;
    }

    if (!game.completedAt) {
      const now = Date.now();
      const frozenClock = getClockValues(game, now);
      game.whiteTimeRemainingMs = frozenClock.whiteTimeRemainingMs;
      game.blackTimeRemainingMs = frozenClock.blackTimeRemainingMs;
      game.completedAt = new Date(now).toISOString();
      game.turnStartedAt = null;
      game.completionReason = reason;
      game.drawOfferBy = null;
      await persistGames();
    }

    return game;
  });
}

export async function finishManagedGame(
  gameId: string,
  winner: Color | null,
  reason: GameCompletionReason
): Promise<ManagedGame | null> {
  return withMutationLock(async () => {
    const game = games.get(gameId);

    if (!game || game.completedAt) {
      return null;
    }

    game.state.winner = winner;

    // Сдача и согласованная ничья завершают партию вне обычного хода.
    // Обновляем итог последней позиции истории, чтобы повтор партии
    // показывал фактический результат, а не winner из предыдущего хода.
    const finalHistoryEntry = game.state.history.at(-1);
    if (finalHistoryEntry) {
      finalHistoryEntry.winner = winner;
    }

    const now = Date.now();
    const frozenClock = getClockValues(game, now);
    game.whiteTimeRemainingMs = frozenClock.whiteTimeRemainingMs;
    game.blackTimeRemainingMs = frozenClock.blackTimeRemainingMs;
    game.completedAt = new Date(now).toISOString();
    game.turnStartedAt = null;
    game.completionReason = reason;
    game.drawOfferBy = null;

    await persistGames();
    return game;
  });
}

export async function setManagedGameDrawOffer(
  gameId: string,
  offerBy: Color | null
): Promise<ManagedGame | null> {
  return withMutationLock(async () => {
    const game = games.get(gameId);
    if (!game || game.completedAt) return null;

    game.drawOfferBy = offerBy;
    await persistGames();
    return game;
  });
}

export async function saveManagedGames(): Promise<void> {
  await withMutationLock(persistGames);
}

export async function removeManagedGame(
  gameId: string
): Promise<boolean> {
  return withMutationLock(async () => {
    const removed = games.delete(gameId);

    if (removed) {
      await persistGames();
    }

    return removed;
  });
}

export function getAllManagedGames(): ManagedGame[] {
  return Array.from(games.values());
}
