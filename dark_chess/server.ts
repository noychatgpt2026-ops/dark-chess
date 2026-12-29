import { createServer } from "node:http";
import { readFile as readFileAsync, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { dataDirectory } from "./server/src/storage/dataDirectory";
import { registerFatalErrorDiagnostics } from "./server/src/runtime/fatalDiagnostics";
import { WebSocket, WebSocketServer } from "ws";

import { Color } from "./server/src/engine/board";
import { Position, getPossibleMoves } from "./server/src/engine/moves";

import {
  registerAccount,
  acceptCurrentAccountDocuments,
  CURRENT_TERMS_VERSION,
  CURRENT_PRIVACY_POLICY_VERSION,
  CURRENT_PERSONAL_DATA_CONSENT_VERSION,
  loginAccount,
  changeAccountPassword,
  getAccountById,
  findAccountByLogin,
  getAllAccounts,
  initializeAccountActivityTracking,
  recordAccountActivity,
  getInactiveAccountIds,
  markAccountDeletionPendingIfInactive,
  forgetAccountActivity
} from "./server/src/auth/accounts";

import {
  createSession,
  validateSession
} from "./server/src/auth/sessions";
import {
  deleteAccountData,
  isAccountDeletionPending,
  markAccountDeletionPending,
  resumePendingAccountDeletions
} from "./server/src/auth/accountDeletion";
import {
  beginUserOperation,
  finishUserOperation,
  waitForUserOperations
} from "./server/src/auth/userOperationGate";

import {
  getOrCreateProfile,
  getProfile,
  getAllProfiles,
  changeNickname,
  changeAvatar,
  setProfileNotificationsEnabled
} from "./server/src/social/profiles";
import {
  registerPushDevice,
  unregisterPushDevice,
  removePushDevicesForUser,
  sendTurnPush
} from "./server/src/social/pushNotifications";

import {
  getStatistics,
  getStatisticsForUsers,
  recordHeadToHeadResult,
  GameMode
} from "./server/src/social/statistics";
import {
  getPlayerGames,
  getAllCompletedGames,
  getCompletedGame,
  saveCompletedGame
} from "./server/src/social/completedGames";

import {
  createInvitation,
  getUserInvitations,
  respondToInvitation,
  rollbackAcceptedInvitation,
  cancelInvitation
} from "./server/src/social/invitations";

import {
  ensureRematchOffer,
  getPendingRematchOffers,
  dismissRematchOffer
} from "./server/src/social/rematchOffers";

import {
  createPublicRequest,
  getPublicRequests,
  getMyPublicRequests,
  getPublicRequestLists,
  joinPublicRequest,
  rollbackJoinedPublicRequest,
  cancelPublicRequest
} from "./server/src/social/publicRequests";

import {
  initializeGameManager,
  createManagedGame,
  activateManagedGame,
  getManagedGame,
  getPlayerManagedGames,
  getPlayerColor,
  completeManagedGame,
  finishManagedGame,
  setManagedGameDrawOffer,
  saveManagedGames,
  removeManagedGame,
  getManagedGameClock,
  advanceManagedGameClock,
  expireManagedGameIfNeeded,
  getAllManagedGames,
  recordManagedGameMove,
  hasEachPlayerMadeAtLeastMoves,
  MIN_MOVES_PER_PLAYER_TO_START_CLOCKS,
  MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION
} from "./server/src/social/gameManager/gameManager";

import {
  registerGameConnections,
  connectPlayerToGame,
  getGameConnection,
  getGameConnections,
  hasGameConnection,
  disconnectPlayerFromGame,
  removeGameConnections
} from "./server/src/social/gameManager/gameConnections";

import {
  makeMove,
  canMakeMove,
  getGameView,
  getGameHistory,
  GameState
} from "./server/src/engine/game";

import { getGameChat, appendGameChatMessage, getGameChatForPlayer, getGameChatUnreadCountsForPlayer, deleteGameChat, getGlobalChat, getGlobalChatForPlayer, getGlobalChatUnreadCountForPlayer, markGlobalChatRead, appendGlobalChatMessage } from "./server/src/social/gameChat";
import { createChatModerationReport, getBlockedUserIds, setUserBlocked, isChatPostingSuspended, purgeExpiredModerationReports } from "./server/src/social/moderation";
import { isGameParticipant } from "./server/src/social/gameAccess";
import { buildLastMoveAtByUser } from "./server/src/social/leaderboardActivity";

// Записываем необработанные фатальные исключения, не подавляя штатное завершение Node.js.
registerFatalErrorDiagnostics();

function logTimestamp(): string {
  return new Date().toLocaleTimeString("ru-RU", { hour12: false });
}

const originalConsoleLog = console.log.bind(console);
const originalConsoleError = console.error.bind(console);

function log(...args: any[]): void {
  originalConsoleLog(`[${logTimestamp()}]`, ...args);
}

function logError(...args: any[]): void {
  originalConsoleError(`[${logTimestamp()}]`, ...args);
}

const Версия = 2612262115;

const avatarDirectory = join(dataDirectory, "avatars");

const httpServer = createServer(async (request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;

  // Публичная проверка доступности Node.js за обратным прокси.
  if (request.method === "GET" && pathname === "/health") {
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(JSON.stringify({
      status: "ok",
      serverVersion: Версия,
      uptimeSeconds: Math.floor(process.uptime())
    }));
    return;
  }

  const match = pathname.match(/^\/avatars\/([A-Za-z0-9_-]+)\.(jpg|png|webp)$/);

  if (!match || request.method !== "GET") {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  try {
    const file = await readFileAsync(join(avatarDirectory, pathname.split("/").pop()!));
    const contentType = match[2] === "png"
      ? "image/png"
      : match[2] === "webp" ? "image/webp" : "image/jpeg";
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(file);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
});

httpServer.on("error", error => {
  logError("Ошибка HTTP-сервера:", error);
});

const wss = new WebSocketServer({
  server: httpServer,
  // Клиентские сообщения невелики; лимита хватает даже для аватара 512 КБ
  // в base64 с JSON-обёрткой и не позволяет присылать огромные кадры.
  maxPayload: 1024 * 1024
});

wss.on("error", error => {
  logError("Ошибка WebSocket-сервера:", error);
});

const aliveSockets = new WeakSet<WebSocket>();

interface OnlineUser {
  socket: WebSocket;
  sockets: Set<WebSocket>;
  login: string;
  nickname: string;
  avatar: string | null;
}

const onlineUsers = new Map<string, OnlineUser>();
// Fast in-memory gate: avoid disk I/O for every message while an account is being deleted.
const deletingUsers = new Set<string>();

// Пользователи, у которых сейчас открыто окно общего чата.
// Один пользователь может открыть чат на нескольких устройствах/вкладках.
interface GlobalChatViewer {
  nickname: string;
  sockets: Set<WebSocket>;
}
const globalChatViewers = new Map<string, GlobalChatViewer>();

function broadcastGlobalChatPresence(): void {
  const players = Array.from(globalChatViewers.entries()).map(([viewerId, viewer]) => ({
    userId: viewerId,
    nickname: viewer.nickname
  }));
  const payload = { type: "global_chat_presence", players };
  for (const viewer of globalChatViewers.values()) {
    for (const viewerSocket of viewer.sockets) send(viewerSocket, payload);
  }
}

function joinGlobalChat(userId: string, socket: WebSocket): void {
  const onlineUser = onlineUsers.get(userId);
  if (!onlineUser || socket.readyState !== WebSocket.OPEN) return;
  let viewer = globalChatViewers.get(userId);
  if (!viewer) {
    viewer = { nickname: onlineUser.nickname, sockets: new Set<WebSocket>() };
    globalChatViewers.set(userId, viewer);
  }
  viewer.nickname = onlineUser.nickname;
  viewer.sockets.add(socket);
  broadcastGlobalChatPresence();
}

function leaveGlobalChat(userId: string, socket: WebSocket): void {
  const viewer = globalChatViewers.get(userId);
  if (!viewer || !viewer.sockets.delete(socket)) return;
  if (viewer.sockets.size === 0) globalChatViewers.delete(userId);
  broadcastGlobalChatPresence();
}

// Запоминаем выбранную партию отдельно для каждого WebSocket-соединения.
const selectedGameBySocket = new WeakMap<WebSocket, string>();

// Все операции, меняющие позицию или проверяющие флаг, выполняются
// последовательно для каждой партии. Это не даёт таймеру увидеть
// уже переключённый ход со временем предыдущего игрока.
const gameOperationQueues = new Map<string, Promise<void>>();
const pendingMoveCounts = new Map<string, number>();

interface PlannedMove {
  from: Position;
  to: Position;
  promotion?: "queen" | "rook" | "bishop" | "knight";
}

const plannedMoves = new Map<string, Partial<Record<Color, PlannedMove>>>();

// Не отправляем предложение реванша повторно при повторной финализации партии.
const rematchOfferSentForGames = new Set<string>();

async function withGameOperationLock<T>(
  gameId: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = gameOperationQueues.get(gameId) ?? Promise.resolve();

  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });

  gameOperationQueues.set(gameId, current);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (gameOperationQueues.get(gameId) === current) {
      gameOperationQueues.delete(gameId);
    }
  }
}

const MAX_SOCKET_BUFFERED_BYTES = 8 * 1024 * 1024;

function send(socket: WebSocket, data: object): void {
  if (socket.readyState !== WebSocket.OPEN) return;

  // Медленный клиент не должен бесконечно накапливать исходящие сообщения
  // и удерживать память всего процесса.
  if (socket.bufferedAmount > MAX_SOCKET_BUFFERED_BYTES) {
    logError(
      "Закрываем WebSocket с переполненной очередью отправки:",
      socket.bufferedAmount
    );
    socket.terminate();
    return;
  }

  let payload: string;
  try {
    payload = JSON.stringify(data);
  } catch (error) {
    logError("Не удалось сериализовать WebSocket-сообщение:", error);
    return;
  }

  try {
    socket.send(payload, error => {
      if (error) {
        logError("Ошибка отправки WebSocket-сообщения:", error);
        socket.terminate();
      }
    });
  } catch (error) {
    logError("Исключение при отправке WebSocket-сообщения:", error);
    socket.terminate();
  }
}

function getOnlineSockets(userId: string): WebSocket[] {
  const user = onlineUsers.get(userId);
  if (!user) return [];
  for (const candidate of user.sockets) {
    if (candidate.readyState !== WebSocket.OPEN) user.sockets.delete(candidate);
  }
  if (user.sockets.size === 0) {
    onlineUsers.delete(userId);
    return [];
  }
  if (!user.sockets.has(user.socket)) user.socket = user.sockets.values().next().value!;
  return Array.from(user.sockets);
}

function sendToOnlineUser(userId: string, data: object): void {
  for (const target of getOnlineSockets(userId)) send(target, data);
}


// --------------------------------------------------
// Завершение партии: архив и рейтинг Эло (K = 32)
// --------------------------------------------------

async function finalizeCompletedGame(
  gameId: string,
  logResult = true
): Promise<void> {
  const managedGame = getManagedGame(gameId);

  if (!managedGame || !managedGame.completedAt) return;

  // Премув больше не может выполниться после завершения партии.
  // Освобождаем временное состояние, не дожидаясь удаления партии из менеджера.
  plannedMoves.delete(gameId);

  const game = managedGame.state;
  const winner = game.winner;
  const winnerId = winner === "white"
    ? managedGame.whitePlayerId
    : winner === "black"
      ? managedGame.blackPlayerId
      : null;

  const completedAt = managedGame.completedAt;
  const archivedGame = await getCompletedGame(gameId);

  if (!archivedGame) {
    await saveCompletedGame({
      id: gameId,
      mode: managedGame.mode,
      whitePlayerId: managedGame.whitePlayerId,
      blackPlayerId: managedGame.blackPlayerId,
      whiteNickname: managedGame.whiteNickname,
      blackNickname: managedGame.blackNickname,
      winnerId,
      result: winner === "white"
        ? "white_win"
        : winner === "black"
          ? "black_win"
          : "draw",
      completionReason: managedGame.completionReason ?? "king_captured",
      createdAt: managedGame.createdAt,
      startedAt: managedGame.startedAt ?? managedGame.createdAt,
      completedAt,
      finalGame: game,
      clock: getManagedGameClock(gameId) ?? undefined,
      movesCount: Math.max(0, game.history.length - 1),
      lastMoveAtByPlayer: managedGame.lastMoveAtByPlayer ?? {}
    });
  }

  const { whiteChange, blackChange } = await recordHeadToHeadResult(
    managedGame.whitePlayerId,
    managedGame.blackPlayerId,
    gameId,
    managedGame.mode as GameMode,
    winner,
    completedAt
  );

  // Предложение сохраняется даже если проигравший сейчас офлайн.
  // Запись создаётся один раз на партию и переживает перезапуск сервера.
  if (winner !== null && !rematchOfferSentForGames.has(gameId)) {
    const loserColor: Color = winner === "white" ? "black" : "white";
    const loserUserId = loserColor === "white"
      ? managedGame.whitePlayerId
      : managedGame.blackPlayerId;
    const opponentUserId = winner === "white"
      ? managedGame.whitePlayerId
      : managedGame.blackPlayerId;
    const opponentNickname = winner === "white"
      ? managedGame.whiteNickname
      : managedGame.blackNickname;

    const offer = await ensureRematchOffer(
      gameId,
      loserUserId,
      opponentUserId,
      opponentNickname,
      managedGame.mode,
      managedGame.duration
    );

    if (offer.status === "pending") {
      for (const loserSocket of getGameConnections(gameId, loserColor)) {
        send(loserSocket, {
          type: "rematch_available",
          offerId: offer.id,
          opponentUserId: offer.opponentUserId,
          opponentNickname: offer.opponentNickname,
          mode: offer.mode,
          duration: offer.duration
        });
      }
    }

    rematchOfferSentForGames.add(gameId);
  }

  if (logResult) {
    log(
      "Результат партии записан: " +
      (winner === "white"
        ? "победили белые"
        : winner === "black"
          ? "победили чёрные"
          : "ничья") +
      `, изменение рейтинга ${whiteChange}/${blackChange}.`
    );
  }

  // Сначала доставляем финальную позицию и обновлённый список партий,
  // где результат уже доступен из архива, и только затем удаляем запись
  // из хранилища активных партий и освобождаем игровые соединения.
  sendGameState(gameId);
  await broadcastOnlinePlayers();

  await removeManagedGame(gameId);
  removeGameConnections(gameId);
}

function isPosition(value: unknown): value is Position {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const position = value as Record<string, unknown>;

  return (
    Number.isInteger(position.row) &&
    Number.isInteger(position.col) &&
    Number(position.row) >= 0 &&
    Number(position.row) < 8 &&
    Number(position.col) >= 0 &&
    Number(position.col) < 8
  );
}

// --------------------------------------------------
// Онлайн-игроки
// --------------------------------------------------

async function sendOnlinePlayers(socket: WebSocket) {
  const users = Array.from(onlineUsers.entries());

  const statisticsByUserId = await getStatisticsForUsers(
    users.map(([userId]) => userId)
  );
  const result = users.map(([userId, user]) => {
    const statistics = statisticsByUserId.get(userId)!;
    return {
      userId,
      login: user.login,
      nickname: user.nickname,
      avatar: user.avatar,
      blitzRating: statistics.blitz.rating,
      correspondenceRating: statistics.correspondence.rating
    };
  });

  send(socket, {
    type: "online_players",
    players: result
  });
}

async function buildLeaderboardPlayers(
  accounts: Awaited<ReturnType<typeof getAllAccounts>>,
  completedGames: Awaited<ReturnType<typeof getAllCompletedGames>>,
  managedGames: ReturnType<typeof getAllManagedGames>
) {
  // Собираем последнее время хода за один проход по партиям,
  // а не сканируем весь архив отдельно для каждого аккаунта.
  const lastMoveAtByUser = buildLastMoveAtByUser([
    ...managedGames,
    ...completedGames
  ]);

  const [profiles, statisticsByUserId] = await Promise.all([
    getAllProfiles(),
    getStatisticsForUsers(accounts.map(account => account.id))
  ]);
  const profilesByUserId = new Map(
    profiles.map(profile => [profile.userId, profile])
  );

  return accounts.map(account => {
    const profile = profilesByUserId.get(account.id);
    const statistics = statisticsByUserId.get(account.id)!;

    return {
      userId: account.id,
      nickname: profile?.nickname ?? account.login,
      avatar: profile?.avatar ?? null,
      blitzRating: statistics.blitz.rating,
      correspondenceRating: statistics.correspondence.rating,
      isOnline: onlineUsers.has(account.id),
      lastMoveAt: lastMoveAtByUser.get(account.id) ?? null
    };
  });
}

async function broadcastOnlinePlayers() {
  const users = Array.from(onlineUsers.entries());
  if (users.length === 0) return;

  // Один общий снимок на всю рассылку. Раньше каждый получатель отдельно
  // перечитывал аккаунты, архив, профили и статистику для всей таблицы.
  const [accounts, archivedGames] = await Promise.all([
    getAllAccounts(),
    getAllCompletedGames()
  ]);
  const managedGames = getAllManagedGames();
  const leaderboardPlayers = await buildLeaderboardPlayers(
    accounts,
    archivedGames,
    managedGames
  );

  const ratingsByUserId = new Map(
    leaderboardPlayers.map(player => [
      player.userId,
      {
        blitzRating: player.blitzRating,
        correspondenceRating: player.correspondenceRating
      }
    ] as const)
  );

  const missingRatingUserIds = users
    .map(([userId]) => userId)
    .filter(userId => !ratingsByUserId.has(userId));
  const fallbackStatistics = missingRatingUserIds.length > 0
    ? await getStatisticsForUsers(missingRatingUserIds)
    : new Map();

  const onlinePlayers = users.map(([userId, user]) => {
    const ratings = ratingsByUserId.get(userId);
    const statistics = fallbackStatistics.get(userId);
    return {
      userId,
      login: user.login,
      nickname: user.nickname,
      avatar: user.avatar,
      blitzRating: ratings?.blitzRating ?? statistics!.blitz.rating,
      correspondenceRating:
        ratings?.correspondenceRating ?? statistics!.correspondence.rating
    };
  });

  const gameTablesSnapshot = { managedGames, archivedGames };

  await Promise.all(users.map(async ([accountId, user]) => {
    for (const target of getOnlineSockets(accountId)) {
      send(target, { type: "online_players", players: onlinePlayers });
      send(target, { type: "leaderboard", players: leaderboardPlayers });
      await sendGameTables(target, accountId, gameTablesSnapshot);
    }
  }));
}

async function sendPublicRequests(
  socket: WebSocket,
  targetUserId: string
) {
  const [requests, myRequests] = await Promise.all([
    getPublicRequests(targetUserId),
    getMyPublicRequests(targetUserId)
  ]);

  const requestsWithProfiles = await Promise.all(
    requests.map(async (request) => {
      const profile = await getProfile(request.fromUserId);

      return {
        ...request,
        fromNickname: profile?.nickname ?? "Игрок",
        fromAvatar: profile?.avatar ?? null
      };
    })
  );

  send(socket, {
    type: "public_requests",
    requests: requestsWithProfiles,
    myRequests
  });
}

async function broadcastPublicRequests() {
  const users = Array.from(onlineUsers.entries());
  if (users.length === 0) return;

  // Один снимок открытых заявок вместо двух чтений файла на каждого игрока.
  const listsByUser = await getPublicRequestLists(
    users.map(([userId]) => userId)
  );

  // Профиль каждого автора загружается не более одного раза за рассылку.
  const senderIds = new Set<string>();
  for (const lists of listsByUser.values()) {
    for (const request of lists.requests) {
      senderIds.add(request.fromUserId);
    }
  }

  const profiles = await Promise.all(
    Array.from(senderIds, async userId =>
      [userId, await getProfile(userId)] as const
    )
  );
  const profilesByUserId = new Map(profiles);

  for (const [targetUserId, user] of users) {
    const lists = listsByUser.get(targetUserId);
    if (!lists) continue;

    sendToOnlineUser(targetUserId, {
      type: "public_requests",
      requests: lists.requests.map(request => ({
        ...request,
        fromNickname:
          profilesByUserId.get(request.fromUserId)?.nickname ?? "Игрок",
        fromAvatar:
          profilesByUserId.get(request.fromUserId)?.avatar ?? null
      })),
      myRequests: lists.myRequests
    });
  }
}

// --------------------------------------------------
// Публичные профили
// --------------------------------------------------

async function sendPublicProfile(
  socket: WebSocket,
  targetUserId: string
) {
  const profile = await getProfile(targetUserId);

  if (!profile) {
    send(socket, {
      type: "error",
      message: "Профиль не найден."
    });
    return;
  }

  const [statistics, games] = await Promise.all([
    getStatistics(targetUserId),
    getPlayerGames(targetUserId)
  ]);

  send(socket, {
    type: "public_profile",
    profile,
    statistics,
    games
  });
}

// --------------------------------------------------
// Список партий пользователя
// --------------------------------------------------

function getActiveGameCount(accountId: string): number {
  return getPlayerManagedGames(accountId).filter(
    game => game.completedAt === null
  ).length;
}

const FREE_ACTIVE_GAME_LIMIT = 3;

/**
 * Проверка выполняется сервером непосредственно перед созданием заявки
 * или партии. Клиент передаёт adRewarded только после reward callback SDK.
 */
function assertGameCreationAd(
  accountId: string,
  adRewarded: unknown
): void {
  if (
    getActiveGameCount(accountId) >= FREE_ACTIVE_GAME_LIMIT &&
    adRewarded !== true
  ) {
    throw new Error(
      "У вас уже 3 активные партии. Чтобы добавить ещё одну, посмотрите рекламу."
    );
  }
}

function sendMyGames(socket: WebSocket, accountId: string) {
  // Передаём и завершённые партии: клиенту это нужно, чтобы не закрывать
  // выбранную финальную доску при обновлении списка или переподключении.
  // В лобби активный список фильтруется отдельно на стороне клиента.
  const games = getPlayerManagedGames(accountId);

  const result = games.map(managedGame => {
    const color = getPlayerColor(managedGame, accountId);

    const opponentId = color === "white"
      ? managedGame.blackPlayerId
      : managedGame.whitePlayerId;
    const opponentNickname = color === "white"
      ? managedGame.blackNickname
      : managedGame.whiteNickname;

    return {
      gameId: managedGame.id,
      opponentAvatar: onlineUsers.get(opponentId)?.avatar ?? null,
      mode: managedGame.mode,
      duration: managedGame.duration,
      opponentNickname,
      color,
      currentTurn: managedGame.state.currentTurn,
      yourTurn: managedGame.state.currentTurn === color,
      winner: managedGame.state.winner,
      startedAt: managedGame.startedAt,
      completedAt: managedGame.completedAt,
      clock: getManagedGameClock(managedGame.id)
    };
  });

  send(socket, {
    type: "my_games",
    games: result,
    activeGameCount: getActiveGameCount(accountId)
  });
}

async function sendGameTables(
  socket: WebSocket,
  accountId: string,
  snapshot?: {
    managedGames: ReturnType<typeof getAllManagedGames>;
    archivedGames: Awaited<ReturnType<typeof getAllCompletedGames>>;
  }
) {
  const managedGames = snapshot?.managedGames ?? getAllManagedGames();
  const archivedGames = snapshot?.archivedGames ?? await getAllCompletedGames();
  const toRow = (game: any, archived: boolean, all: boolean) => {
    const isWhite = game.whitePlayerId === accountId;
    const isBlack = game.blackPlayerId === accountId;
    const color = isWhite ? "white" : isBlack ? "black" : null;
    const winner = archived ? game.finalGame?.winner ?? null : game.state.winner;
    const completedAt = archived ? game.completedAt : game.completedAt;
    const startedAt = archived ? game.startedAt : game.startedAt;
    const createdAt = archived ? game.createdAt ?? game.startedAt : game.createdAt;
    const endTime = completedAt ? Date.parse(completedAt) : Date.now();
    const startTime = Date.parse(startedAt ?? createdAt);
    const elapsedMs = Number.isFinite(startTime) ? Math.max(0, endTime - startTime) : 0;
    const winnerNickname = winner === "white"
      ? game.whiteNickname
      : winner === "black"
        ? game.blackNickname
        : null;
    return {
      gameId: game.id,
      createdAt,
      startedAt,
      completedAt,
      whiteNickname: game.whiteNickname,
      blackNickname: game.blackNickname,
      whiteAvatar: onlineUsers.get(game.whitePlayerId)?.avatar ?? null,
      blackAvatar: onlineUsers.get(game.blackPlayerId)?.avatar ?? null,
      opponentNickname: color === "white" ? game.blackNickname : game.whiteNickname,
      opponentAvatar: color === "white"
        ? onlineUsers.get(game.blackPlayerId)?.avatar ?? null
        : onlineUsers.get(game.whitePlayerId)?.avatar ?? null,
      mode: game.mode,
      duration: game.duration,
      elapsedMs,
      movesCount: archived
        ? Math.max(
            0,
            Number(
              game.movesCount ??
              (Array.isArray(game.finalGame?.history)
                ? game.finalGame.history.length - 1
                : 0)
            ) || 0
          )
        : Math.max(0, game.state.history.length - 1),
      color,
      yourTurn: color !== null && !completedAt && !winner &&
        (archived ? false : game.state.currentTurn === color),
      currentTurn: archived ? game.finalGame?.currentTurn : game.state.currentTurn,
      winner,
      winnerNickname,
      result: winner === "white" ? "1–0" :
        winner === "black" ? "0–1" :
        completedAt ? "½–½" : "—",
      status: completedAt ? "Завершена" : (archived ? "Завершена" : game.isActive ? "Идёт" : "Начинается"),
      isArchived: archived
    };
  };

  // Архивная запись является источником истины для завершённой партии.
  // Если тот же gameId ещё присутствует в менеджере активных партий
  // (например, из-за устаревшего снимка состояния), не показываем её
  // повторно как незавершённую.
  const archivedIds = new Set(archivedGames.map(game => game.id));
  const managedRows = managedGames
    .filter(game =>
      !archivedIds.has(game.id) &&
      (game.completedAt != null || game.state.winner != null)
    )
    .map(game => toRow(game, false, false));
  const archivedRows = archivedGames
    .map(game => toRow(game, true, true));
  const allGames = [...managedRows, ...archivedRows]
    .sort((a, b) => Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? ""));
  const myGames = allGames.filter(game =>
    game.color === "white" || game.color === "black"
  );
  const blockedChatUserIds = await getBlockedUserIds(accountId);
  const unreadByGame = await getGameChatUnreadCountsForPlayer(
    myGames.map(game => game.gameId),
    accountId,
    blockedChatUserIds
  );
  const myGamesWithUnread = myGames.map(game => ({
    ...game,
    chatUnreadCount: unreadByGame.get(game.gameId) ?? 0
  }));
  const unreadByGameId = new Map(
    myGamesWithUnread.map(game => [game.gameId, game.chatUnreadCount] as const)
  );
  const allGamesWithUnread = allGames.map(game => ({
    ...game,
    chatUnreadCount: game.color === "white" || game.color === "black"
      ? unreadByGameId.get(game.gameId) ?? 0
      : 0
  }));
  send(socket, {
    type: "game_tables",
    myGames: myGamesWithUnread,
    allGames: allGamesWithUnread,
    activeGameCount: getActiveGameCount(accountId)
  });
}

function broadcastGameLists(gameId: string) {
  const managedGame = getManagedGame(gameId);

  if (!managedGame) {
    return;
  }

  for (const accountId of [managedGame.whitePlayerId, managedGame.blackPlayerId]) {
    // Refresh every active session, not only sockets currently viewing this game.
    // The launcher badge counts turns across all of the user's simultaneous games.
    for (const socket of getOnlineSockets(accountId)) {
      sendMyGames(socket, accountId);
    }
  }
}

// --------------------------------------------------
// Состояние отдельной партии
// --------------------------------------------------

function getPlayerPossibleMoves(
  game: GameState,
  color: Color,
  visible: boolean[][]
): Record<string, Position[]> {
  const result: Record<string, Position[]> = {};

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const piece = game.board[row][col];
      if (!piece || piece.color !== color) continue;

      const from = { row, col };
      const moves = getPossibleMoves(game.board, from)
        .filter(to => visible[to.row][to.col]);

      // Рокировка — отдельное специальное правило движка.
      if (piece.type === "king") {
        for (const destination of getCastlingMoves(game, color)) {
          const [toRow, toCol] = destination.split(",").map(Number);
          if (!moves.some(move => move.row === toRow && move.col === toCol)) {
            moves.push({ row: toRow, col: toCol });
          }
        }
      }

      result[`${row},${col}`] = moves;
    }
  }

  return result;
}

function sendGameState(gameId: string) {
  const managedGame = getManagedGame(gameId);

  if (!managedGame) {
    return;
  }

  const game = managedGame.state;

  for (const color of ["white", "black"] as Color[]) {
    const sockets = getGameConnections(gameId, color);
    if (sockets.length === 0) continue;

    const view = getGameView(game, color, managedGame.completedAt !== null);

    for (const socket of sockets) {
    send(socket, {
      type: "game_state",
      gameId,
      color,
      mode: managedGame.mode,
      whiteNickname: managedGame.whiteNickname,
      blackNickname: managedGame.blackNickname,
      whiteUserId: managedGame.whitePlayerId,
      blackUserId: managedGame.blackPlayerId,
      whiteAvatar: onlineUsers.get(managedGame.whitePlayerId)?.avatar ?? null,
      blackAvatar: onlineUsers.get(managedGame.blackPlayerId)?.avatar ?? null,
      chatAllowed: true,
      board: view.board,
      visible: view.visible,
      castlingMoves: getCastlingMoves(game, color),
      currentTurn: game.currentTurn,
      winner: game.winner,
      completedAt: managedGame.completedAt,
      completionReason: managedGame.completionReason,
      drawOfferBy: managedGame.drawOfferBy,
      isActive: managedGame.isActive,
      historyLength: game.history.length,
      clock: getManagedGameClock(gameId)
    });

    // Полная таблица ходов отправляется отдельным сообщением:
    // один раз при открытии партии и после каждого обновления позиции.
    send(socket, {
      type: "possible_moves",
      gameId,
      color,
      moves: managedGame.completedAt === null
        ? getPlayerPossibleMoves(game, color, view.visible)
        : {}
    });
    }
  }

  broadcastGameLists(gameId);
}

function getCastlingMoves(game: GameState, color: Color): string[] {
  const row = color === "white" ? 7 : 0;
  const rights = game.castlingRights;
  const king = game.board[row][4];
  if (!king || king.type !== "king" || king.color !== color) return [];

  const moves: string[] = [];
  const kingSideRight = color === "white" ? rights.whiteKingSide : rights.blackKingSide;
  const queenSideRight = color === "white" ? rights.whiteQueenSide : rights.blackQueenSide;
  const kingSideRook = game.board[row][7];
  if (kingSideRight && kingSideRook?.type === "rook" &&
      kingSideRook.color === color && game.board[row][5] === null &&
      game.board[row][6] === null) {
    moves.push(`${row},6`);
  }

  const queenSideRook = game.board[row][0];
  if (queenSideRight && queenSideRook?.type === "rook" &&
      queenSideRook.color === color && game.board[row][1] === null &&
      game.board[row][2] === null && game.board[row][3] === null) {
    moves.push(`${row},2`);
  }
  return moves;
}

function sendGameClock(gameId: string) {
  const managedGame = getManagedGame(gameId);
  if (!managedGame) return;

  const clock = getManagedGameClock(gameId);
  if (!clock) return;

  for (const color of ["white", "black"] as Color[]) {
    for (const socket of getGameConnections(gameId, color)) {
      send(socket, { type: "clock_tick", gameId, clock });
    }
  }
}

async function sendGameStateToSocket(
  socket: WebSocket,
  gameId: string,
  accountId: string
) {
  const managedGame = getManagedGame(gameId);

  if (managedGame) {
    const color = getPlayerColor(managedGame, accountId);
    const revealAll = managedGame.completedAt !== null;
    if (!color && !revealAll) return;

    const view = getGameView(managedGame.state, color ?? "white", revealAll);

    send(socket, {
      type: "game_state",
      gameId,
      color,
      mode: managedGame.mode,
      whiteNickname: managedGame.whiteNickname,
      blackNickname: managedGame.blackNickname,
      whiteUserId: managedGame.whitePlayerId,
      blackUserId: managedGame.blackPlayerId,
      whiteAvatar: onlineUsers.get(managedGame.whitePlayerId)?.avatar ?? null,
      blackAvatar: onlineUsers.get(managedGame.blackPlayerId)?.avatar ?? null,
      chatAllowed: color !== null,
      board: view.board,
      visible: view.visible,
      castlingMoves: color ? getCastlingMoves(managedGame.state, color) : [],
      currentTurn: managedGame.state.currentTurn,
      winner: managedGame.state.winner,
      completedAt: managedGame.completedAt,
      completionReason: managedGame.completionReason,
      drawOfferBy: color ? managedGame.drawOfferBy : null,
      isActive: color ? managedGame.isActive : false,
      historyLength: managedGame.state.history.length,
      clock: color ? getManagedGameClock(gameId) : null,
      readOnly: revealAll || !color
    });

    if (color) {
      send(socket, {
        type: "possible_moves",
        gameId,
        color,
        moves: revealAll
          ? {}
          : getPlayerPossibleMoves(managedGame.state, color, view.visible)
      });
    }
    return;
  }

  // Архивные партии доступны любому авторизованному игроку только для просмотра.
  const archivedGame = await getCompletedGame(gameId);
  if (!archivedGame) return;

  const view = getGameView(archivedGame.finalGame, "white", true);
  // Сохраняем цвет участника при просмотре архивной партии.
  // Для стороннего зрителя цвет остаётся null.
  const archivedPlayerColor: Color | null =
    archivedGame.whitePlayerId === accountId
      ? "white"
      : archivedGame.blackPlayerId === accountId
        ? "black"
        : null;
  send(socket, {
    type: "game_state",
    gameId,
    color: archivedPlayerColor,
    mode: archivedGame.mode,
    whiteNickname: archivedGame.whiteNickname,
    blackNickname: archivedGame.blackNickname,
    whiteUserId: archivedGame.whitePlayerId,
    blackUserId: archivedGame.blackPlayerId,
    whiteAvatar: (await getProfile(archivedGame.whitePlayerId))?.avatar ?? null,
    blackAvatar: (await getProfile(archivedGame.blackPlayerId))?.avatar ?? null,
    chatAllowed:
      archivedGame.whitePlayerId === accountId ||
      archivedGame.blackPlayerId === accountId,
    board: view.board,
    visible: view.visible,
    castlingMoves: [],
    currentTurn: archivedGame.finalGame.currentTurn,
    winner: archivedGame.finalGame.winner,
    completedAt: archivedGame.completedAt,
    completionReason: archivedGame.completionReason ?? null,
    drawOfferBy: null,
    isActive: false,
    historyLength: archivedGame.finalGame.history.length,
    clock: archivedGame.clock ?? null,
    readOnly: true
  });
}

// --------------------------------------------------
// История отдельной партии
// --------------------------------------------------

function sendGameHistory(
  socket: WebSocket,
  gameId: string,
  color: Color
) {
  const managedGame = getManagedGame(gameId);

  if (!managedGame) {
    send(socket, {
      type: "error",
      message: "Партия не найдена."
    });
    return;
  }

  const history = getGameHistory(managedGame.state);

  const entries = history.map((entry, index) => {
    const historicalGame: GameState = {
      board: entry.board,
      currentTurn: entry.currentTurn,
      winner: entry.winner,
      castlingRights: { ...entry.castlingRights },
      history: []
    };

    const view = getGameView(historicalGame, color, managedGame.completedAt !== null);

    const previousView = index > 0
      ? getGameView(
          {
            board: history[index - 1].board,
            currentTurn: history[index - 1].currentTurn,
            winner: history[index - 1].winner,
            castlingRights: {
              ...history[index - 1].castlingRights
            },
            history: []
          },
          color,
          managedGame.completedAt !== null
        )
      : null;

    let safeMove: {
      color: Color;
      from?: Position;
      to?: Position;
      capturedPiece?: {
        type: string;
        color: Color;
      } | null;
    } | null = null;

    if (entry.move) {
      const move = entry.move;

      // В завершённой партии история полностью открыта всем зрителям.
      // Пока партия активна, сохраняем маскирование ходов соперника по туману войны.
      if (managedGame.completedAt !== null || move.color === color) {
        safeMove = {
          color: move.color,
          from: { ...move.from },
          to: { ...move.to },
          capturedPiece: move.capturedPiece
            ? { ...move.capturedPiece }
            : null
        };
      } else {
        safeMove = {
          color: move.color
        };

        if (
          previousView?.visible[move.from.row][move.from.col]
        ) {
          safeMove.from = { ...move.from };
        }

        if (view.visible[move.to.row][move.to.col]) {
          safeMove.to = { ...move.to };
        }

        if (
          previousView?.visible[move.to.row][move.to.col]
        ) {
          safeMove.capturedPiece = move.capturedPiece
            ? { ...move.capturedPiece }
            : null;
        }
      }
    }

    return {
      ply: entry.ply,
      move: safeMove,
      board: view.board,
      visible: view.visible,
      currentTurn: entry.currentTurn,
      winner: entry.winner
    };
  });

  send(socket, {
    type: "game_history",
    gameId,
    entries
  });
}

async function sendArchivedGameHistory(
  socket: WebSocket,
  gameId: string
): Promise<void> {
  const archivedGame = await getCompletedGame(gameId);
  if (!archivedGame) {
    send(socket, { type: "error", message: "Завершённая партия не найдена." });
    return;
  }

  const history = getGameHistory(archivedGame.finalGame);
  const entries = history.map(entry => {
    const historicalGame: GameState = {
      board: entry.board,
      currentTurn: entry.currentTurn,
      winner: entry.winner,
      castlingRights: { ...entry.castlingRights },
      history: []
    };
    const view = getGameView(historicalGame, "white", true);
    return {
      ply: entry.ply,
      move: entry.move ? {
        color: entry.move.color,
        from: { ...entry.move.from },
        to: { ...entry.move.to },
        capturedPiece: entry.move.capturedPiece
          ? { ...entry.move.capturedPiece }
          : null
      } : null,
      board: view.board,
      visible: view.visible,
      currentTurn: entry.currentTurn,
      winner: entry.winner
    };
  });

  send(socket, { type: "game_history", gameId, entries });
}

// --------------------------------------------------
// Подключение пользователя к сохранённым партиям
// --------------------------------------------------

function attachUserToGames(accountId: string, socket: WebSocket) {
  // Не восстанавливаем подключения к завершённым партиям.
  const games = getPlayerManagedGames(accountId).filter(
    managedGame =>
      managedGame.state.winner == null &&
      managedGame.completedAt == null
  );

  for (const managedGame of games) {
    const color = getPlayerColor(managedGame, accountId);

    if (!color) {
      continue;
    }

    registerGameConnections(managedGame.id);
    connectPlayerToGame(managedGame.id, color, socket);

    const opponentColor: Color = color === "white" ? "black" : "white";
    const opponentSockets = getGameConnections(managedGame.id, opponentColor);
    const opponentNickname = opponentColor === "white"
      ? managedGame.whiteNickname
      : managedGame.blackNickname;

    send(socket, {
      type: "opponent_connection",
      gameId: managedGame.id,
      status: opponentSockets.length > 0 ? "connected" : "disconnected",
      playerColor: opponentColor,
      nickname: opponentNickname
    });

    const reconnectingNickname = color === "white"
      ? managedGame.whiteNickname
      : managedGame.blackNickname;
    for (const opponentSocket of opponentSockets) {
      send(opponentSocket, {
        type: "opponent_connection",
        gameId: managedGame.id,
        status: "connected",
        playerColor: color,
        nickname: reconnectingNickname
      });
    }
  }

  return games;
}

/**
 * Prepare every active game before removing an account. Each game is handled
 * under the same queue as moves, resignations and clock expiry.
 */
async function prepareAccountForDeletion(userId: string): Promise<void> {
  const accountGames = getAllManagedGames().filter(game =>
    game.whitePlayerId === userId || game.blackPlayerId === userId
  );

  for (const listedGame of accountGames) {
    await withGameOperationLock(listedGame.id, async () => {
      const game = getManagedGame(listedGame.id);
      if (!game || (game.whitePlayerId !== userId && game.blackPlayerId !== userId)) {
        return;
      }

      if (game.completedAt || game.state.winner) {
        if (!game.completedAt) await completeManagedGame(game.id);
        await finalizeCompletedGame(game.id, false);
      } else if (hasEachPlayerMadeAtLeastMoves(
        game,
        MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION
      )) {
        const winner: Color = game.whitePlayerId === userId ? "black" : "white";
        const finished = await finishManagedGame(game.id, winner, "resignation");
        if (finished) await finalizeCompletedGame(game.id, false);
      } else {
        await deleteGameChat(game.id);
        const removed = await removeManagedGame(game.id);
        if (removed) {
          plannedMoves.delete(game.id);
          const participants = [game.whitePlayerId, game.blackPlayerId];
          for (const participantId of participants) {
            for (const participantSocket of getOnlineSockets(participantId)) {
              send(participantSocket, {
                type: "game_discarded",
                gameId: game.id,
                message: "Партия удалена вместе с аккаунтом одного из участников."
              });
              sendMyGames(participantSocket, participantId);
            }
          }
          removeGameConnections(game.id);
        }
      }
    });
  }

  // Push-токены больше не должны оставаться привязанными к удалённому аккаунту.
  await removePushDevicesForUser(userId);
}

function getAccountInactivityCutoff(now = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
  return cutoff;
}

let inactivityCleanupRunning = false;

async function purgeInactiveAccounts(): Promise<number> {
  if (inactivityCleanupRunning) return 0;
  inactivityCleanupRunning = true;

  try {
    const cutoff = getAccountInactivityCutoff();
    const expiredReports = await purgeExpiredModerationReports(cutoff);
    if (expiredReports > 0) {
      log("Удалены устаревшие рассмотренные жалобы:", expiredReports);
    }
    const candidates = await getInactiveAccountIds(cutoff);
    let marked = 0;

    for (const candidateId of candidates) {
      // An online user is active even if they have not sent a message recently.
      if (onlineUsers.has(candidateId)) continue;
      if (await markAccountDeletionPendingIfInactive(candidateId, cutoff)) {
        marked++;
      }
    }

    // Also retries deletions left pending by a previous interrupted attempt.
    const completed = await resumePendingAccountDeletions(prepareAccountForDeletion);
    for (const candidateId of candidates) forgetAccountActivity(candidateId);

    if (marked > 0 || completed > 0) {
      log("Очистка неактивных аккаунтов:", { marked, completed });
    }
    return completed;
  } finally {
    inactivityCleanupRunning = false;
  }
}

// --------------------------------------------------
// WebSocket
// --------------------------------------------------

wss.on("connection", (socket) => {
  log("Новое WebSocket-соединение");

  aliveSockets.add(socket);
  socket.on("pong", () => {
    aliveSockets.add(socket);
  });

  let userId: string | null = null;
  let pendingConsentAccountId: string | null = null;
  let pendingConsentLogin: string | null = null;
  let pendingConsentToken: string | undefined;
  let currentGameId: string | null = null;
  let authenticating = false;

  send(socket, {
    type: "auth_required",
    message: "Войдите в аккаунт или зарегистрируйтесь.",
    serverVersion: Версия,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyPolicyVersion: CURRENT_PRIVACY_POLICY_VERSION,
    personalDataConsentVersion: CURRENT_PERSONAL_DATA_CONSENT_VERSION
  });

  // ------------------------------------------------
  // Авторизация и восстановление партий
  // ------------------------------------------------

  async function joinGame(
    accountId: string,
    accountLogin: string,
    existingToken?: string
  ) {
    try {
      if (await isAccountDeletionPending(accountId)) {
        send(socket, { type: "error", message: "Аккаунт удаляется. Вход невозможен." });
        return;
      }
      const accountRecord = await getAccountById(accountId);
      if (!accountRecord) {
        send(socket, { type: "error", message: "Аккаунт не найден. Войдите снова." });
        return;
      }
      const consent = accountRecord.consent;
      if (
        consent?.termsVersion !== CURRENT_TERMS_VERSION ||
        consent?.privacyPolicyVersion !== CURRENT_PRIVACY_POLICY_VERSION ||
        consent?.personalDataConsentVersion !== CURRENT_PERSONAL_DATA_CONSENT_VERSION ||
        !consent.termsAcceptedAt ||
        !consent.personalDataConsentAcceptedAt
      ) {
        pendingConsentAccountId = accountId;
        pendingConsentLogin = accountLogin;
        pendingConsentToken = existingToken;
        send(socket, {
          type: "consent_required",
          termsVersion: CURRENT_TERMS_VERSION,
          privacyPolicyVersion: CURRENT_PRIVACY_POLICY_VERSION,
          personalDataConsentVersion: CURRENT_PERSONAL_DATA_CONSENT_VERSION,
          message: "Для продолжения необходимо отдельно принять Пользовательское соглашение и дать согласие на обработку персональных данных. Если вы не согласны, запросите удаление аккаунта по адресу noy.info@gmail.com."
        });
        return;
      }
      pendingConsentAccountId = null;
      pendingConsentLogin = null;
      pendingConsentToken = undefined;
      const token = existingToken ?? await createSession(accountId);

      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }

      const profile = await getOrCreateProfile({
        id: accountId,
        login: accountLogin
      } as Parameters<typeof getOrCreateProfile>[0]);

      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }
      try {
        await recordAccountActivity(accountId);
      } catch (error) {
        logError("Не удалось обновить время активности аккаунта:", error);
      }
      if (await isAccountDeletionPending(accountId)) {
        send(socket, { type: "error", message: "Аккаунт удаляется. Вход невозможен." });
        return;
      }

      userId = accountId;

      const existingOnlineUser = onlineUsers.get(accountId);
      if (existingOnlineUser) {
        existingOnlineUser.sockets.add(socket);
        if (existingOnlineUser.socket.readyState !== WebSocket.OPEN) existingOnlineUser.socket = socket;
        existingOnlineUser.login = accountLogin;
        existingOnlineUser.nickname = profile.nickname;
        existingOnlineUser.avatar = profile.avatar;
      } else {
        onlineUsers.set(accountId, {
          socket,
          sockets: new Set<WebSocket>([socket]),
          login: accountLogin,
          nickname: profile.nickname,
          avatar: profile.avatar
        });
      }

      log("Успешная авторизация пользователя.");

      send(socket, {
        type: "auth_success",
        userId: accountId,
        login: accountLogin,
        token,
        profile: {
          userId: profile.userId,
          nickname: profile.nickname,
          avatar: profile.avatar,
          createdAt: profile.createdAt,
          nicknameHistory: profile.nicknameHistory
        }
      });

      const games = attachUserToGames(accountId, socket);

      // Автоматически выбираем только активную партию.
      // Завершённые партии не восстанавливаются как текущая игра.
      currentGameId = games.find(
        managedGame =>
          managedGame.state.winner == null &&
          managedGame.completedAt == null
      )?.id ?? null;

      if (currentGameId) {
        selectedGameBySocket.set(socket, currentGameId);
      } else {
        selectedGameBySocket.delete(socket);
      }

      send(socket, {
        type: "lobby",
        message: "Вы в сети. Выберите одну из своих партий."
      });

      sendMyGames(socket, accountId);

      const invitations = await getUserInvitations(accountId);

      send(socket, {
        type: "invitations",
        invitations
      });

      const pendingRematchOffers = await getPendingRematchOffers(accountId);
      for (const offer of pendingRematchOffers) {
        send(socket, {
          type: "rematch_available",
          offerId: offer.id,
          opponentUserId: offer.opponentUserId,
          opponentNickname: offer.opponentNickname,
          mode: offer.mode,
          duration: offer.duration
        });
      }

      await sendPublicRequests(socket, accountId);

      if (currentGameId) {
        sendGameState(currentGameId);
      }

      await broadcastOnlinePlayers();
    } catch (error) {
      logError("Ошибка завершения авторизации пользователя:", error);
      send(socket, {
        type: "error",
        message: "Не удалось завершить вход. Повторите попытку."
      });
    }
  } 

  // ------------------------------------------------
  // Получение текущей партии
  // ------------------------------------------------

  function getCurrentManagedGame() {
    if (!userId) {
      return null;
    }

    const candidateGameIds = [
      selectedGameBySocket.get(socket),
      currentGameId
    ];

    for (const gameId of candidateGameIds) {
      if (!gameId) {
        continue;
      }

      const managedGame = getManagedGame(gameId);

      if (!managedGame) {
        continue;
      }

      const color = getPlayerColor(managedGame, userId);

      const isCompleted =
        managedGame.state.winner != null ||
        managedGame.completedAt != null;

      if (
        !color ||
        (!isCompleted && !hasGameConnection(gameId, color, socket))
      ) {
        continue;
      }

      currentGameId = gameId;
      selectedGameBySocket.set(socket, gameId);

      return { managedGame, color };
    }

    // Если партия создана для уже подключённого игрока, его локальный
    // currentGameId мог остаться пустым или указывать на прежнюю партию.
    for (const managedGame of getPlayerManagedGames(userId)) {
      const color = getPlayerColor(managedGame, userId);

      if (color && hasGameConnection(managedGame.id, color, socket)) {
        currentGameId = managedGame.id;
        selectedGameBySocket.set(socket, managedGame.id);

        return { managedGame, color };
      }
    }

    return null;
  }

  // ------------------------------------------------
  // Обработка сообщений
  // ------------------------------------------------

  socket.on("message", (data) => {
    const rawMessage = data.toString();
    let messageTypeForTracking: unknown = null;
    try {
      const preview: unknown = JSON.parse(rawMessage);
      if (typeof preview === "object" && preview !== null && !Array.isArray(preview)) {
        messageTypeForTracking = (preview as { type?: unknown }).type;
      }
    } catch {
      // The main handler below returns the normal malformed-message response.
    }

    const operationUserId = userId;
    const tracksUserOperation = operationUserId !== null && messageTypeForTracking !== "delete_account";
    if (tracksUserOperation) {
      if (deletingUsers.has(operationUserId)) {
        send(socket, { type: "error", message: "Аккаунт удаляется. Повторный вход будет недоступен." });
        return;
      }
      beginUserOperation(operationUserId);
    }

    void (async () => {
    let parsed: unknown;

    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      send(socket, {
        type: "error",
        message: "Некорректный формат сообщения."
      });
      return;
    }

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      send(socket, {
        type: "error",
        message: "Сообщение должно быть объектом."
      });
      return;
    }

    const message = parsed as {
      type?: unknown;
      login?: unknown;
      password?: unknown;
      acceptedTerms?: unknown;
      acceptedPersonalDataConsent?: unknown;
      termsVersion?: unknown;
      privacyPolicyVersion?: unknown;
      personalDataConsentVersion?: unknown;
      currentPassword?: unknown;
      newPassword?: unknown;
      token?: unknown;
      enabled?: unknown;
      from?: unknown;
      to?: unknown;
      promotion?: unknown;
      userId?: unknown;
      nickname?: unknown;
      gameId?: unknown;
      mode?: unknown;
      duration?: unknown;
      invitationId?: unknown;
      accept?: unknown;
requestId?: unknown;
      offerId?: unknown;
      adRewarded?: unknown;
      preset?: unknown;
      imageBase64?: unknown;
      mimeType?: unknown;
      text?: unknown;
      targetUserId?: unknown;
      chatType?: unknown;
      chatId?: unknown;
      messageId?: unknown;
      reason?: unknown;
      details?: unknown;
    };

    // ----------------------------------------------
    // Авторизация
    // ----------------------------------------------

    if (!userId) {
      if (authenticating) {
        send(socket, {
          type: "error",
          message: "Предыдущий запрос авторизации ещё обрабатывается."
        });
        return;
      }

      authenticating = true;

      try {
        if (message.type === "accept_documents") {
          if (!pendingConsentAccountId || !pendingConsentLogin) {
            send(socket, { type: "error", message: "Нет ожидающего подтверждения документов. Повторите вход." });
            return;
          }
          const consentResult = await acceptCurrentAccountDocuments(
            pendingConsentAccountId,
            {
              acceptedTerms: message.acceptedTerms === true,
              acceptedPersonalDataConsent: message.acceptedPersonalDataConsent === true,
              termsVersion: typeof message.termsVersion === "string" ? message.termsVersion : "",
              privacyPolicyVersion: typeof message.privacyPolicyVersion === "string" ? message.privacyPolicyVersion : "",
              personalDataConsentVersion: typeof message.personalDataConsentVersion === "string" ? message.personalDataConsentVersion : ""
            }
          );
          if (!consentResult.success) {
            send(socket, { type: "error", message: consentResult.message });
            return;
          }
          const acceptedAccountId = pendingConsentAccountId;
          const acceptedLogin = pendingConsentLogin;
          const acceptedToken = pendingConsentToken;
          pendingConsentAccountId = null;
          pendingConsentLogin = null;
          pendingConsentToken = undefined;
          await joinGame(acceptedAccountId, acceptedLogin, acceptedToken);
          return;
        }

        if (
          message.type === "register" ||
          message.type === "login"
        ) {
          if (
            typeof message.login !== "string" ||
            typeof message.password !== "string"
          ) {
            send(socket, {
              type: "error",
              message: "Укажите логин и пароль."
            });
            return;
          }

          if (message.type === "register") {
            const result = await registerAccount(
              message.login,
              message.password,
              {
                acceptedTerms: message.acceptedTerms === true,
                acceptedPersonalDataConsent: message.acceptedPersonalDataConsent === true,
                termsVersion: typeof message.termsVersion === "string" ? message.termsVersion : "",
                privacyPolicyVersion: typeof message.privacyPolicyVersion === "string" ? message.privacyPolicyVersion : "",
                personalDataConsentVersion: typeof message.personalDataConsentVersion === "string" ? message.personalDataConsentVersion : ""
              }
            );

            if (!result.success || !result.account) {
              send(socket, {
                type: "error",
                message: result.message
              });
              return;
            }

            await joinGame(
              result.account.id,
              result.account.login
            );

            return;
          }

          const account = await loginAccount(
            message.login,
            message.password
          );

          if (!account) {
            send(socket, {
              type: "error",
              message: "Неверный логин или пароль."
            });
            return;
          }

          await joinGame(account.id, account.login);
          return;
        }

        if (message.type === "authenticate") {
          if (typeof message.token !== "string") {
            send(socket, {
              type: "error",
              message: "Отсутствует токен авторизации."
            });
            return;
          }

          const accountId = await validateSession(message.token);

          if (!accountId) {
            send(socket, {
              type: "error",
              message: "Сессия недействительна или истекла. Войдите снова."
            });
            return;
          }

          const account = await getAccountById(accountId);

          if (!account) {
            send(socket, {
              type: "error",
              message: "Аккаунт не найден. Войдите снова."
            });
            return;
          }

          await joinGame(
            account.id,
            account.login,
            message.token
          );

          return;
        }

        send(socket, {
          type: "error",
          message: "Сначала необходимо войти или зарегистрироваться."
        });
      } catch (error) {
        logError("Ошибка авторизации:", error);

        send(socket, {
          type: "error",
          message: "Не удалось выполнить авторизацию. Попробуйте ещё раз."
        });
      } finally {
        authenticating = false;
      }

      return;
    }

    // ----------------------------------------------
    // Удаление аккаунта
    // ----------------------------------------------

    if (message.type === "delete_account") {
      if (deletingUsers.has(userId)) {
        send(socket, { type: "error", message: "Удаление аккаунта уже выполняется." });
        return;
      }

      if (typeof message.password !== "string") {
        send(socket, { type: "error", message: "Для удаления аккаунта укажите пароль." });
        return;
      }

      const onlineUser = onlineUsers.get(userId);
      const verifiedAccount = onlineUser
        ? await loginAccount(onlineUser.login, message.password)
        : null;

      if (!verifiedAccount || verifiedAccount.id !== userId) {
        send(socket, { type: "error", message: "Неверный пароль." });
        return;
      }

      // Re-check after password verification: another socket may have started
      // deletion while bcrypt was running.
      if (deletingUsers.has(userId)) {
        send(socket, { type: "error", message: "Удаление аккаунта уже выполняется." });
        return;
      }

      try {
        deletingUsers.add(userId);
        await markAccountDeletionPending(userId);
        // Stop new requests synchronously above, then let already-running requests finish
        // before removing data so a delayed write cannot recreate deleted personal data.
        await waitForUserOperations(userId);

        await prepareAccountForDeletion(userId);
        await deleteAccountData(userId);
        forgetAccountActivity(userId);

        const userSockets = onlineUsers.get(userId)?.sockets ?? new Set<WebSocket>();
        for (const userSocket of userSockets) {
          leaveGlobalChat(userId, userSocket);
          send(userSocket, { type: "account_deleted" });
          userSocket.close(1000, "Account deleted");
        }
        onlineUsers.delete(userId);
        globalChatViewers.delete(userId);

        log("Аккаунт и связанные данные удалены.");
        await broadcastOnlinePlayers();
        broadcastGlobalChatPresence();
      } catch (error) {
        logError("Не удалось завершить удаление аккаунта:", error);
        send(socket, {
          type: "error",
          message: "Удаление началось, но не завершилось. Аккаунт заблокирован; очистка повторится при следующем запуске сервера."
        });
        const failedSockets = onlineUsers.get(userId)?.sockets ?? new Set<WebSocket>();
        for (const failedSocket of failedSockets) {
          leaveGlobalChat(userId, failedSocket);
          failedSocket.close(1011, "Account deletion pending");
        }
        onlineUsers.delete(userId);
        globalChatViewers.delete(userId);
        broadcastGlobalChatPresence();
        await broadcastOnlinePlayers();
      }
      return;
    }

    if (deletingUsers.has(userId)) {
      send(socket, { type: "error", message: "Аккаунт удаляется. Повторный вход будет недоступен." });
      return;
    }

    void recordAccountActivity(userId).catch(error => {
      logError("Не удалось обновить время активности аккаунта:", error);
    });

    // ----------------------------------------------
    // Список онлайн-игроков
    // ----------------------------------------------

    if (message.type === "get_online_players") {
      await sendOnlinePlayers(socket);
      return;
    }

    // ----------------------------------------------
    // Таблица рейтинга
    // ----------------------------------------------

    if (message.type === "get_leaderboard") {
      const [accounts, completedGames] = await Promise.all([
        getAllAccounts(),
        getAllCompletedGames()
      ]);
      const players = await buildLeaderboardPlayers(
        accounts,
        completedGames,
        getAllManagedGames()
      );

      send(socket, {
        type: "leaderboard",
        players
      });
      return;
    }

    // ----------------------------------------------
    // Публичный профиль
    // ----------------------------------------------

    // ----------------------------------------------
    // Смена пароля
    // ----------------------------------------------

    if (message.type === "change_password") {
      if (
        typeof message.currentPassword !== "string" ||
        typeof message.newPassword !== "string"
      ) {
        send(socket, {
          type: "error",
          message: "Укажите текущий и новый пароль."
        });
        return;
      }

      const result = await changeAccountPassword(
        userId,
        message.currentPassword,
        message.newPassword
      );

      if (!result.success) {
        send(socket, {
          type: "error",
          message: result.message
        });
        return;
      }

      send(socket, {
        type: "password_changed",
        message: result.message
      });
      return;
    }

    // ----------------------------------------------
    // Изменение аватара
    // ----------------------------------------------

    if (message.type === "change_avatar") {
      let avatar: string | null;

      if (message.preset === "none") {
        avatar = null;
      } else if (
        typeof message.preset === "string" &&
        ["preset:knight", "preset:crown", "preset:fox", "preset:owl", "preset:robot", "preset:dragon"].includes(message.preset)
      ) {
        avatar = message.preset;
      } else if (
        typeof message.imageBase64 === "string" &&
        typeof message.mimeType === "string"
      ) {
        const mimeToExtension: Record<string, string> = {
          "image/jpeg": "jpg",
          "image/png": "png",
          "image/webp": "webp"
        };
        const extension = mimeToExtension[message.mimeType];
        if (!extension) {
          send(socket, { type: "error", message: "Поддерживаются JPG, PNG и WebP." });
          return;
        }

        const image = Buffer.from(message.imageBase64, "base64");
        if (image.length === 0 || image.length > 512 * 1024) {
          send(socket, { type: "error", message: "Размер аватара не должен превышать 512 КБ." });
          return;
        }
        const validImage =
          (extension === "jpg" && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff) ||
          (extension === "png" && image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
          (extension === "webp" && image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP");
        if (!validImage) {
          send(socket, { type: "error", message: "Файл не является корректным изображением." });
          return;
        }

        await mkdir(avatarDirectory, { recursive: true });
        const filename = userId + "." + extension;
        await writeFile(join(avatarDirectory, filename), image);
        avatar = "/avatars/" + filename;
      } else {
        send(socket, { type: "error", message: "Выберите готовый аватар или изображение." });
        return;
      }

      const result = await changeAvatar(userId, avatar);
      if (!result.success || !result.profile) {
        send(socket, { type: "error", message: result.message });
        return;
      }

      const onlineUser = onlineUsers.get(userId);
      if (onlineUser) onlineUser.avatar = result.profile.avatar;

      sendToOnlineUser(userId, { type: "avatar_updated", profile: result.profile });

      // Обновляем аватары во всех открытых партиях этого игрока.
      // Второй участник также получает новое игровое состояние.
      for (const game of getPlayerManagedGames(userId)) {
        sendGameState(game.id);
      }

      await broadcastOnlinePlayers();
      return;
    }

    if (message.type === "register_push_token") {
      if (typeof message.token !== "string") {
        send(socket, { type: "error", message: "Не указан push-токен." });
        return;
      }
      try {
        const profile = await getProfile(userId);
        if (profile?.notificationsEnabled !== true) {
          send(socket, { type: "push_token_not_registered", reason: "notifications_disabled" });
          return;
        }
        await registerPushDevice(userId, message.token);
        send(socket, { type: "push_token_registered" });
      } catch (error) {
        logError("Не удалось сохранить push-токен:", error);
        send(socket, { type: "error", message: "Не удалось зарегистрировать уведомления на устройстве." });
      }
      return;
    }

    if (message.type === "unregister_push_token") {
      if (typeof message.token === "string") {
        await unregisterPushDevice(userId, message.token);
      }
      return;
    }

    if (message.type === "set_notification_settings") {
      if (typeof message.enabled !== "boolean") {
        send(socket, {
          type: "error",
          message: "Некорректное значение настройки уведомлений."
        });
        return;
      }

      const result = await setProfileNotificationsEnabled(userId, message.enabled);
      if (!result.success || !result.profile) {
        send(socket, { type: "error", message: result.message });
        return;
      }

      sendToOnlineUser(userId, {
        type: "profile_updated",
        profile: result.profile
      });
      return;
    }

    if (message.type === "get_profile") {
      if (typeof message.userId !== "string") {
        send(socket, {
          type: "error",
          message: "Не указан пользователь."
        });
        return;
      }

      await sendPublicProfile(socket, message.userId);
      return;
    }

    // ----------------------------------------------
    // Смена никнейма
    // ----------------------------------------------

    if (message.type === "change_nickname") {
      if (typeof message.nickname !== "string") {
        send(socket, {
          type: "error",
          message: "Укажите новый никнейм."
        });
        return;
      }

      const result = await changeNickname(
        userId,
        message.nickname
      );

      if (!result.success || !result.profile) {
        send(socket, {
          type: "error",
          message: result.message
        });
        return;
      }

      const onlineUser = onlineUsers.get(userId);

      if (onlineUser) {
        onlineUser.nickname = result.profile.nickname;
      }

      sendToOnlineUser(userId, {
        type: "profile_updated",
        profile: result.profile
      });

      await broadcastOnlinePlayers();
      return;
    }

    // ----------------------------------------------
    // Запрос своих партий
    // ----------------------------------------------

    if (message.type === "get_game_tables") {
      await sendGameTables(socket, userId);
      return;
    }

    if (message.type === "get_invitations") {
  const userInvitations = await getUserInvitations(userId);

  const invitationsWithProfiles = await Promise.all(
    userInvitations.map(async (invitation) => {
      const senderProfile = await getProfile(invitation.fromUserId);

      return {
        ...invitation,
        fromNickname: senderProfile?.nickname ?? "Игрок",
        fromAvatar: senderProfile?.avatar ?? null
      };
    })
  );

  send(socket, {
    type: "invitations",
    invitations: invitationsWithProfiles
  });

  return;


}

if (message.type === "dismiss_rematch_offer") {
  if (typeof message.offerId !== "string") {
    send(socket, {
      type: "error",
      message: "Не указано предложение реванша."
    });
    return;
  }

  await dismissRematchOffer(message.offerId, userId);
  return;
}

if (message.type === "create_invitation") {
  if (
    typeof message.userId !== "string" ||
   typeof message.mode !== "string" ||
!["blitz", "correspondence"].includes(message.mode) ||
    typeof message.duration !== "number"
  ) {
    send(socket, {
      type: "error",
      message: "Некорректные данные приглашения."
    });
    return;
  }

  try {
    assertGameCreationAd(userId, message.adRewarded);
    const targetAccount = await getAccountById(message.userId);

    if (!targetAccount) {
      send(socket, {
        type: "error",
        message: "Игрок с таким логином не найден."
      });
      return;
    }

    const invitation = await createInvitation(
      userId,
      targetAccount.id,
       message.mode as "blitz" | "correspondence",
      message.duration
    );

    send(socket, {
      type: "invitation_created",
      invitation
    });

    const recipient = onlineUsers.get(targetAccount.id);

    if (recipient) {
      sendToOnlineUser(targetAccount.id, {
        type: "invitations",
        invitations: await getUserInvitations(targetAccount.id)
      });
    }

    sendToOnlineUser(userId, {
      type: "invitations",
      invitations: await getUserInvitations(userId)
    });
  } catch (error) {
    send(socket, {
      type: "error",
      message: error instanceof Error
        ? error.message
        : "Не удалось создать приглашение."
    });
  }

  return;
}

    if (message.type === "respond_invitation") {
      if (
        typeof message.invitationId !== "string" ||
        typeof message.accept !== "boolean"
      ) {
        send(socket, {
          type: "error",
          message: "Некорректный ответ на приглашение."
        });
        return;
      }

      let acceptedInvitationId: string | null = null;
      try {
        if (message.accept) {
          assertGameCreationAd(userId, message.adRewarded);
        }

        const invitation = await respondToInvitation(
          message.invitationId,
          userId,
          message.accept
        );

if (invitation.status === "accepted") {
  acceptedInvitationId = invitation.id;
  const fromProfile = await getProfile(invitation.fromUserId);
  const toProfile = await getProfile(invitation.toUserId);

  if (!fromProfile || !toProfile) {
    throw new Error("Не удалось получить профили игроков.");
  }

  const game = await createManagedGame(
    invitation.fromUserId,
    invitation.toUserId,
    fromProfile.nickname,
    toProfile.nickname,
    invitation.mode,
    invitation.duration
  );
  // После создания партии откатывать принятое приглашение уже нельзя:
  // партия существует, даже если последующая рассылка состояния даст сбой.
  acceptedInvitationId = null;

  const fromPlayer = onlineUsers.get(invitation.fromUserId);
const toPlayer = onlineUsers.get(invitation.toUserId);

if (fromPlayer) {
  for (const playerSocket of getOnlineSockets(invitation.fromUserId)) {
    connectPlayerToGame(game.id, "white", playerSocket);
    selectedGameBySocket.set(playerSocket, game.id);
  }
}

if (toPlayer) {
  for (const playerSocket of getOnlineSockets(invitation.toUserId)) {
    connectPlayerToGame(game.id, "black", playerSocket);
    selectedGameBySocket.set(playerSocket, game.id);
  }
}

currentGameId = game.id;
selectedGameBySocket.set(socket, game.id);
sendGameState(game.id);
await broadcastOnlinePlayers();
}

sendToOnlineUser(userId, { type: "invitation_updated", invitation });

        const sender = onlineUsers.get(invitation.fromUserId);

        if (sender) {
          sendToOnlineUser(invitation.fromUserId, {
            type: "invitations",
            invitations: await getUserInvitations(invitation.fromUserId)
          });
        }

        sendToOnlineUser(userId, { type: "invitations", invitations: await getUserInvitations(userId) });
      } catch (error) {
        if (acceptedInvitationId) {
          try {
            await rollbackAcceptedInvitation(acceptedInvitationId, userId);
            const refreshedInvitations = await getUserInvitations(userId);
            sendToOnlineUser(userId, { type: "invitations", invitations: refreshedInvitations });
            const rolledBackInvitation = refreshedInvitations.find(
              item => item.id === acceptedInvitationId
            );
            if (rolledBackInvitation) {
              const sender = onlineUsers.get(rolledBackInvitation.fromUserId);
              if (sender) {
                sendToOnlineUser(rolledBackInvitation.fromUserId, {
                  type: "invitations",
                  invitations: await getUserInvitations(rolledBackInvitation.fromUserId)
                });
              }
            }
          } catch (rollbackError) {
            logError("Не удалось вернуть приглашение после ошибки создания партии:", rollbackError);
          }
        }
        send(socket, {
          type: "error",
          message: error instanceof Error
            ? error.message
            : "Не удалось обработать приглашение."
        });
      }

      return;
    }

    
    

    // ----------------------------------------------
    // Переключение между партиями
    // ----------------------------------------------

    if (message.type === "cancel_invitation") {
      if (typeof message.invitationId !== "string") {
        send(socket, {
          type: "error",
          message: "Не указан номер приглашения."
        });
        return;
      }

      try {
        const invitation = await cancelInvitation(
          message.invitationId,
          userId
        );

        sendToOnlineUser(userId, { type: "invitation_updated", invitation });

        const recipient = onlineUsers.get(invitation.toUserId);

        if (recipient) {
          sendToOnlineUser(invitation.toUserId, {
            type: "invitations",
            invitations: await getUserInvitations(invitation.toUserId)
          });
        }

        sendToOnlineUser(userId, { type: "invitations", invitations: await getUserInvitations(userId) });
      } catch (error) {
        send(socket, {
          type: "error",
          message: error instanceof Error
            ? error.message
            : "Не удалось отменить приглашение."
        });
      }

      return;
    }

// ----------------------------------------------
// Открытые заявки на игру
// ----------------------------------------------

if (message.type === "get_public_requests") {
  await sendPublicRequests(socket, userId);
  return;
}

if (message.type === "create_public_request") {
  if (
    typeof message.mode !== "string" ||
    !["blitz", "correspondence"].includes(message.mode) ||
    typeof message.duration !== "number"
  ) {
    send(socket, {
      type: "error",
      message: "Некорректные данные открытой заявки."
    });
    return;
  }

  try {
    assertGameCreationAd(userId, message.adRewarded);
    const request = await createPublicRequest(
      userId,
      message.mode as "blitz" | "correspondence",
      message.duration
    );

    send(socket, {
      type: "public_request_created",
      request
    });

    await broadcastPublicRequests();
  } catch (error) {
    send(socket, {
      type: "error",
      message: error instanceof Error
        ? error.message
        : "Не удалось создать заявку."
    });
  }

  return;
}

if (message.type === "join_public_request") {
  if (typeof message.requestId !== "string") {
    send(socket, {
      type: "error",
      message: "Не указана открытая заявка."
    });
    return;
  }

  let claimedRequestId: string | null = null;
  try {
    assertGameCreationAd(userId, message.adRewarded);
    const availableRequests = await getPublicRequests(userId);
    const targetRequest = availableRequests.find(
      request => request.id === message.requestId
    );

    if (!targetRequest) {
      throw new Error("Открытая заявка не найдена или уже недоступна.");
    }

    const owner = onlineUsers.get(targetRequest.fromUserId);

    if (!owner || getOnlineSockets(targetRequest.fromUserId).length === 0) {
      throw new Error("Автор заявки сейчас не в сети.");
    }

    const [ownerProfile, joiningProfile] = await Promise.all([
      getProfile(targetRequest.fromUserId),
      getProfile(userId)
    ]);

    if (!ownerProfile || !joiningProfile) {
      throw new Error("Не удалось получить профили игроков.");
    }

    const request = await joinPublicRequest(
      message.requestId,
      userId
    );
    claimedRequestId = request.id;

    const game = await createManagedGame(
      request.fromUserId,
      userId,
      ownerProfile.nickname,
      joiningProfile.nickname,
      request.mode,
      request.duration
    );
    // После создания партии заявка уже исполнена; дальнейшие ошибки
    // рассылки не должны повторно открывать её для второго игрока.
    claimedRequestId = null;

    for (const ownerSocket of getOnlineSockets(targetRequest.fromUserId)) {
      connectPlayerToGame(game.id, "white", ownerSocket);
      selectedGameBySocket.set(ownerSocket, game.id);
    }
    connectPlayerToGame(game.id, "black", socket);
    selectedGameBySocket.set(socket, game.id);
    currentGameId = game.id;

    sendGameState(game.id);
    await broadcastOnlinePlayers();

    send(socket, {
      type: "public_request_joined",
      request
    });

    await broadcastPublicRequests();
  } catch (error) {
    if (claimedRequestId) {
      try {
        await rollbackJoinedPublicRequest(claimedRequestId, userId);
        await broadcastPublicRequests();
      } catch (rollbackError) {
        logError("Не удалось освободить открытую заявку после ошибки создания партии:", rollbackError);
      }
    }
    send(socket, {
      type: "error",
      message: error instanceof Error
        ? error.message
        : "Не удалось присоединиться к заявке."
    });
  }

  return;
}

if (message.type === "cancel_public_request") {
  if (typeof message.requestId !== "string") {
    send(socket, {
      type: "error",
      message: "Не указана заявка для отмены."
    });
    return;
  }

  try {
    const request = await cancelPublicRequest(
      message.requestId,
      userId
    );

    send(socket, {
      type: "public_request_cancelled",
      request
    });

    await broadcastPublicRequests();
  } catch (error) {
    send(socket, {
      type: "error",
      message: error instanceof Error
        ? error.message
        : "Не удалось отменить заявку."
    });
  }

  return;
}

    if (message.type === "select_game") {
  if (typeof message.gameId !== "string") {
    send(socket, {
      type: "error",
      message: "Не указан номер партии."
    });
    return;
  }

  const managedGame = getManagedGame(message.gameId);
  const archivedGame = managedGame ? null : await getCompletedGame(message.gameId);
  const isManagedParticipant = isGameParticipant(managedGame, userId);

  const isCompletedManagedGame = managedGame !== null &&
    managedGame.completedAt !== null;

  if (!isManagedParticipant && !archivedGame && !isCompletedManagedGame) {
    send(socket, {
      type: "error",
      message: "Партия не найдена или недоступна для просмотра."
    });
    return;
  }

  // Активные партии доступны только участникам; завершённые архивные —
  // любому авторизованному пользователю в режиме только чтения.
  if (managedGame && !isManagedParticipant && !managedGame.completedAt) {
    send(socket, {
      type: "error",
      message: "Активную партию могут открыть только её участники."
    });
    return;
  }

  currentGameId = message.gameId;
  selectedGameBySocket.set(socket, currentGameId);

  await sendGameStateToSocket(socket, currentGameId, userId);

  const isArchivedParticipant = isGameParticipant(archivedGame, userId);
  if (isManagedParticipant || isArchivedParticipant) {
    const blockedIds = new Set(await getBlockedUserIds(userId));
    const chatState = await getGameChatForPlayer(currentGameId, userId, [...blockedIds]);
    send(socket, {
      type: "game_chat",
      gameId: currentGameId,
      messages: chatState.messages.filter(item => !blockedIds.has(item.authorId)),
      unreadCount: chatState.unreadCount
    });
  }
  return;
}
    // Пользовательская блокировка действует на сообщения в чатах.
    if (message.type === "block_chat_user" || message.type === "unblock_chat_user") {
      const targetUserId = typeof message.targetUserId === "string" ? message.targetUserId : "";
      const result = await setUserBlocked(userId, targetUserId, message.type === "block_chat_user");
      send(socket, {
        type: "chat_user_block_updated",
        targetUserId,
        blocked: result.blocked,
        success: result.success
      });
      return;
    }

    // Жалоба привязывается к конкретному сохранённому сообщению, а не к произвольному тексту клиента.
    if (message.type === "report_chat_message") {
      const chatType = message.chatType;
      const validatedChatType = chatType === "global" || chatType === "game"
        ? chatType
        : null;
      const chatId = typeof message.chatId === "string" ? message.chatId : null;
      const messageId = typeof message.messageId === "string" ? message.messageId : "";
      const reason = typeof message.reason === "string" ? message.reason.trim() : "";
      const details = typeof message.details === "string" ? message.details.trim() : "";
      let reportedMessage: { authorId: string; text: string } | undefined;

      if (validatedChatType === "global") {
        const messages = await getGlobalChat();
        reportedMessage = messages.find(item => item.id === messageId);
      } else if (validatedChatType === "game" && chatId) {
        const reportGame = getManagedGame(chatId) ?? await getCompletedGame(chatId);
        if (reportGame && isGameParticipant(reportGame, userId)) {
          const chat = await getGameChatForPlayer(chatId, userId);
          reportedMessage = chat.messages.find(item => item.id === messageId);
        }
      }

      if (!reportedMessage || !validatedChatType || reportedMessage.authorId === userId) {
        send(socket, { type: "chat_report_result", success: false, message: "Сообщение для жалобы не найдено." });
        return;
      }

      const result = await createChatModerationReport({
        reporterId: userId,
        targetUserId: reportedMessage.authorId,
        chatType: validatedChatType,
        chatId,
        messageId,
        messageText: reportedMessage.text,
        reason,
        details
      });
      send(socket, {
        type: "chat_report_result",
        success: result.success,
        duplicate: result.duplicate ?? false,
        message: result.success
          ? (result.duplicate ? "Жалоба на это сообщение уже отправлена." : "Жалоба отправлена модерации.")
          : "Не удалось отправить жалобу. Проверьте причину и попробуйте снова."
      });
      return;
    }

    // Присутствие в общем чате учитывается отдельно для каждого WebSocket.
    if (message.type === "join_global_chat") {
      joinGlobalChat(userId, socket);
      return;
    }

    if (message.type === "leave_global_chat") {
      leaveGlobalChat(userId, socket);
      return;
    }

    // Общий чат доступен всем авторизованным пользователям.
    if (message.type === "mark_global_chat_read") {
      await markGlobalChatRead(userId);
      return;
    }

    if (message.type === "get_global_chat" || message.type === "send_global_chat") {
      if (message.type === "get_global_chat") {
        const chat = await getGlobalChatForPlayer(userId);
        const blockedIds = new Set(await getBlockedUserIds(userId));
        send(socket, {
          type: "global_chat",
          messages: chat.messages.filter(item => !blockedIds.has(item.authorId)),
          unreadCount: chat.unreadCount
        });
        return;
      }

      if (typeof message.text !== "string") {
        send(socket, { type: "error", message: "Текст сообщения некорректен." });
        return;
      }
      const chatText = message.text.trim();
      if (!chatText || chatText.length > 1000) {
        send(socket, {
          type: "error",
          message: "Сообщение должно содержать от 1 до 1000 символов."
        });
        return;
      }

      if (await isChatPostingSuspended(userId)) {
        send(socket, {
          type: "error",
          message: "Возможность отправлять сообщения в чат временно ограничена модератором."
        });
        return;
      }

      const author = onlineUsers.get(userId);
      const messages = await appendGlobalChatMessage(
        userId,
        author?.nickname ?? "Игрок",
        chatText
      );

      // Обновляем список сообщений и персональный счётчик у каждого игрока.
      for (const recipientId of onlineUsers.keys()) {
        const blockedIds = new Set(await getBlockedUserIds(recipientId));
        const unreadCount = await getGlobalChatUnreadCountForPlayer(recipientId, [...blockedIds]);
        sendToOnlineUser(recipientId, {
          type: "global_chat",
          messages: messages.filter(item => !blockedIds.has(item.authorId)),
          unreadCount
        });
      }
      return;
    }

    // Чат привязан к конкретной партии и доступен только её участникам.
    if (message.type === "get_game_chat" || message.type === "send_game_chat") {
      if (typeof message.gameId !== "string") {
        send(socket, { type: "error", message: "Не указан номер партии." });
        return;
      }

      // Завершённые партии после перезапуска доступны из архива.
      const chatGame = getManagedGame(message.gameId) ??
        await getCompletedGame(message.gameId);
      const isParticipant = isGameParticipant(chatGame, userId);
      if (!chatGame || !isParticipant) {
        send(socket, { type: "error", message: "Чат этой партии вам недоступен." });
        return;
      }

      if (message.type === "get_game_chat") {
        const chat = await getGameChat(chatGame.id, userId);
        const blockedIds = new Set(await getBlockedUserIds(userId));
        send(socket, {
          type: "game_chat",
          gameId: chatGame.id,
          messages: chat.messages.filter(item => !blockedIds.has(item.authorId)),
          unreadCount: chat.unreadCount
        });
        return;
      }

      if (typeof message.text !== "string") {
        send(socket, { type: "error", message: "Текст сообщения некорректен." });
        return;
      }
      const chatText = message.text.trim();
      if (!chatText || chatText.length > 1000) {
        send(socket, {
          type: "error",
          message: "Сообщение должно содержать от 1 до 1000 символов."
        });
        return;
      }

      if (await isChatPostingSuspended(userId)) {
        send(socket, {
          type: "error",
          message: "Возможность отправлять сообщения в чат временно ограничена модератором."
        });
        return;
      }

      const author = onlineUsers.get(userId);
      const messages = await appendGameChatMessage(
        chatGame.id,
        userId,
        author?.nickname ?? "Игрок",
        chatText
      );

      for (const recipientColor of ["white", "black"] as Color[]) {
        const recipientId = recipientColor === "white"
          ? chatGame.whitePlayerId
          : chatGame.blackPlayerId;
        if (getOnlineSockets(recipientId).length === 0) continue;

        const blockedIds = new Set(await getBlockedUserIds(recipientId));
        const recipientChat = recipientId === userId
          ? await getGameChat(chatGame.id, recipientId)
          : await getGameChatForPlayer(chatGame.id, recipientId, [...blockedIds]);
        sendToOnlineUser(recipientId, {
          type: "game_chat",
          gameId: chatGame.id,
          messages: recipientChat.messages.filter(item => !blockedIds.has(item.authorId)),
          unreadCount: recipientChat.unreadCount
        });
      }
      return;
    }

    // ----------------------------------------------
    // История завершённой архивной партии
    // ----------------------------------------------

    if (message.type === "get_history") {
      const selectedId = selectedGameBySocket.get(socket);
      if (selectedId) {
        const archived = await getCompletedGame(selectedId);
        if (archived) {
          await sendArchivedGameHistory(socket, selectedId);
          return;
        }
      }
    }

    // Просмотр истории завершённой managed-партии доступен любому
    // авторизованному игроку; режим просмотра не даёт игровых прав.
    if (message.type === "get_history") {
      const selectedId = selectedGameBySocket.get(socket);
      const selectedManaged = selectedId ? getManagedGame(selectedId) : null;
      if (selectedManaged?.completedAt &&
          !getPlayerColor(selectedManaged, userId)) {
        sendGameHistory(socket, selectedManaged.id, "white");
        return;
      }
    }

    // ----------------------------------------------
    // Проверка выбранной партии
    // ----------------------------------------------

    const current = getCurrentManagedGame();

    if (!current) {
      send(socket, {
        type: "error",
        message: "Выберите партию или дождитесь приглашения."
      });
      return;
    }

    const { managedGame, color } = current;

    // ----------------------------------------------
    // История ходов
    // ----------------------------------------------

    if (message.type === "get_history") {
      sendGameHistory(socket, managedGame.id, color);
      return;
    }

    // ----------------------------------------------
    // Управление активной партией
    // ----------------------------------------------

    const isGameAction = [
      "resign",
      "offer_draw",
      "withdraw_draw_offer",
      "accept_draw",
      "decline_draw"
    ].includes(String(message.type));

    if (isGameAction) {
      const plans = plannedMoves.get(managedGame.id);
      if (plans?.[color]) {
        delete plans[color];
        if (Object.keys(plans).length === 0) {
          plannedMoves.delete(managedGame.id);
        }
        send(socket, {
          type: "premove_cancelled",
          gameId: managedGame.id,
          reason: "План отменён из-за другого игрового действия."
        });
      }

      await withGameOperationLock(managedGame.id, async () => {
        const currentManagedGame = getManagedGame(managedGame.id);

        if (
          !currentManagedGame ||
          currentManagedGame.completedAt ||
          currentManagedGame.state.winner
        ) {
          send(socket, {
            type: "error",
            action: message.type,
            message: "Эта партия уже завершена."
          });
          return;
        }

        if (!currentManagedGame.isActive && message.type !== "resign") {
          send(socket, {
            type: "error",
            action: message.type,
            message: "Это действие доступно после начала отсчёта игровых часов."
          });
          return;
        }

        const expired = await expireManagedGameIfNeeded(
          currentManagedGame.id,
          Date.now()
        );

        if (expired) {
          await finalizeCompletedGame(currentManagedGame.id);
          sendGameState(currentManagedGame.id);
          await broadcastOnlinePlayers();
          return;
        }

        switch (message.type) {
          case "resign": {
            if (!hasEachPlayerMadeAtLeastMoves(
              currentManagedGame,
              MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION
            )) {
              const discardedGameId = currentManagedGame.id;
              const players = [
                { color: "white" as const, id: currentManagedGame.whitePlayerId },
                { color: "black" as const, id: currentManagedGame.blackPlayerId }
              ];
              const playerConnections = players;

              await deleteGameChat(discardedGameId);
              const removed = await removeManagedGame(discardedGameId);
              if (!removed) {
                send(socket, {
                  type: "error",
                  action: "resign",
                  message: "Не удалось удалить несостоявшуюся партию."
                });
                return;
              }

              plannedMoves.delete(discardedGameId);
              if (currentGameId === discardedGameId) {
                currentGameId = null;
              }

              for (const player of playerConnections) {
                for (const playerSocket of getOnlineSockets(player.id)) {
                  send(playerSocket, {
                    type: "game_discarded",
                    gameId: discardedGameId,
                    message: "Партия не засчитана и удалена: каждый игрок не успел сделать по два хода."
                  });
                  sendMyGames(playerSocket, player.id);
                }
              }

              removeGameConnections(discardedGameId);
              await broadcastOnlinePlayers();
              return;
            }

            const opponentColor: Color =
              color === "white" ? "black" : "white";

            await finishManagedGame(
              currentManagedGame.id,
              opponentColor,
              "resignation"
            );
            await finalizeCompletedGame(currentManagedGame.id);
            sendGameState(currentManagedGame.id);
            await broadcastOnlinePlayers();
            return;
          }

          case "offer_draw": {
            if (currentManagedGame.drawOfferBy !== null) {
              send(socket, {
                type: "error",
                action: "offer_draw",
                message: "Предложение ничьей уже ожидает ответа."
              });
              return;
            }

            await setManagedGameDrawOffer(currentManagedGame.id, color);
            sendGameState(currentManagedGame.id);
            return;
          }

          case "withdraw_draw_offer": {
            if (currentManagedGame.drawOfferBy !== color) {
              send(socket, {
                type: "error",
                action: "withdraw_draw_offer",
                message: "У вас нет действующего предложения ничьей."
              });
              return;
            }

            await setManagedGameDrawOffer(currentManagedGame.id, null);
            sendGameState(currentManagedGame.id);
            return;
          }

          case "decline_draw": {
            if (
              currentManagedGame.drawOfferBy === null ||
              currentManagedGame.drawOfferBy === color
            ) {
              send(socket, {
                type: "error",
                action: "decline_draw",
                message: "Нет предложения ничьей от соперника."
              });
              return;
            }

            const offerer = currentManagedGame.drawOfferBy;
            await setManagedGameDrawOffer(currentManagedGame.id, null);
            sendGameState(currentManagedGame.id);

            for (const offererSocket of getGameConnections(currentManagedGame.id, offerer)) {
              send(offererSocket, {
                type: "draw_offer_declined",
                gameId: currentManagedGame.id
              });
            }
            return;
          }

          case "accept_draw": {
            if (
              currentManagedGame.drawOfferBy === null ||
              currentManagedGame.drawOfferBy === color
            ) {
              send(socket, {
                type: "error",
                action: "accept_draw",
                message: "Нет предложения ничьей от соперника."
              });
              return;
            }

            await finishManagedGame(
              currentManagedGame.id,
              null,
              "draw_agreed"
            );
            await finalizeCompletedGame(currentManagedGame.id);
            sendGameState(currentManagedGame.id);
            await broadcastOnlinePlayers();
            return;
          }
        }
      });

      return;
    }

    // ----------------------------------------------
    // Ход заранее
    // ----------------------------------------------

    if (
      message.type === "set_premove" ||
      message.type === "cancel_premove"
    ) {
      const current = getCurrentManagedGame();
      if (!current) {
        send(socket, {
          type: "error",
          action: "premove",
          message: "Сначала откройте свою партию."
        });
        return;
      }

      await withGameOperationLock(current.managedGame.id, async () => {
        const game = current.managedGame.state;
        const plans = plannedMoves.get(current.managedGame.id) ?? {};

        if (message.type === "cancel_premove") {
          delete plans[color];
          if (Object.keys(plans).length === 0) {
            plannedMoves.delete(current.managedGame.id);
          } else {
            plannedMoves.set(current.managedGame.id, plans);
          }

          send(socket, {
            type: "premove_cancelled",
            gameId: current.managedGame.id
          });

          // После отмены сразу повторно отправляем актуальную полную
          // таблицу ходов для всех фигур игрока. Клиент не зависит
          // от сохранённого снимка подсказок до установки premove.
          const currentView = getGameView(game, color);
          send(socket, {
            type: "possible_moves",
            gameId: current.managedGame.id,
            color,
            moves: getPlayerPossibleMoves(game, color, currentView.visible)
          });
          return;
        }

        if (
          current.managedGame.completedAt ||
          game.winner ||
          game.currentTurn === color ||
          !isPosition(message.from) ||
          !isPosition(message.to)
        ) {
          send(socket, {
            type: "error",
            action: "premove",
            message: "Сейчас нельзя запланировать этот ход."
          });
          return;
        }

        const piece = game.board[message.from.row][message.from.col];
        const view = getGameView(game, color);
        if (
          !piece ||
          piece.color !== color ||
          !view.visible[message.from.row][message.from.col] ||
          !view.visible[message.to.row][message.to.col]
        ) {
          send(socket, {
            type: "error",
            action: "premove",
            message: "Фигура или целевая клетка сейчас недоступна."
          });
          return;
        }

        const promotionValues = [
          "queen", "rook", "bishop", "knight"
        ] as const;
        if (
          message.promotion !== undefined &&
          !promotionValues.includes(
            message.promotion as typeof promotionValues[number]
          )
        ) {
          send(socket, {
            type: "error",
            action: "premove",
            message: "Недопустимый тип превращения пешки."
          });
          return;
        }

        plans[color] = {
          from: { ...message.from },
          to: { ...message.to },
          promotion: message.promotion as
            | typeof promotionValues[number]
            | undefined
        };
        plannedMoves.set(current.managedGame.id, plans);
        send(socket, {
          type: "premove_set",
          gameId: current.managedGame.id,
          from: plans[color]!.from,
          to: plans[color]!.to,
          piece: { ...piece }
        });
      });
      return;
    }

    // ----------------------------------------------
    // Ход
    // ----------------------------------------------

    if (message.type !== "move") {
      send(socket, {
        type: "error",
        message: "Неизвестная команда."
      });
      return;
    }

    // Не ставим в очередь ход, который был отправлен до наступления
    // очереди игрока. Повторная проверка ниже защищает от гонок.
    if (managedGame.state.currentTurn !== color) {
      send(socket, {
        type: "error",
        action: "move",
          gameId: managedGame.id,
        message: "Сейчас ход другого игрока."
      });
      return;
    }

    const moveReceivedAt = Date.now();
    pendingMoveCounts.set(
      managedGame.id,
      (pendingMoveCounts.get(managedGame.id) ?? 0) + 1
    );

    await withGameOperationLock(managedGame.id, async () => {
      const pendingCount = pendingMoveCounts.get(managedGame.id) ?? 0;
      if (pendingCount <= 1) {
        pendingMoveCounts.delete(managedGame.id);
      } else {
        pendingMoveCounts.set(managedGame.id, pendingCount - 1);
      }

      const currentManagedGame = getManagedGame(managedGame.id);

      if (
        !currentManagedGame ||
        currentManagedGame.completedAt ||
        currentManagedGame.state.winner
      ) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Эта партия уже завершена или больше не существует."
        });
        return;
      }

      const game = currentManagedGame.state;

      // Проверка флага выполняется внутри общей очереди партии.
      // Пока обрабатывается ход, секундный таймер не может проверить
      // часы на промежуточном состоянии доски.
      const clockExpired = await expireManagedGameIfNeeded(
        currentManagedGame.id,
        moveReceivedAt
      );

      if (clockExpired) {
        await completeManagedGame(currentManagedGame.id);
        await finalizeCompletedGame(currentManagedGame.id);
        sendGameState(currentManagedGame.id);
        await broadcastOnlinePlayers();
        return;
      }

      if (game.winner) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Эта партия уже завершена."
        });
        return;
      }

      if (game.currentTurn !== color) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Сейчас ход другого игрока."
        });
        return;
      }

      if (
        !isPosition(message.from) ||
        !isPosition(message.to)
      ) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Некорректные координаты."
        });
        return;
      }

      const piece = game.board[message.from.row][message.from.col];

      if (!piece || piece.color !== color) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Нельзя ходить чужой фигурой."
        });
        return;
      }

      const promotionValues = [
        "queen",
        "rook",
        "bishop",
        "knight"
      ] as const;

      if (
        message.promotion !== undefined &&
        !promotionValues.includes(
          message.promotion as typeof promotionValues[number]
        )
      ) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Недопустимый тип превращения пешки."
        });
        return;
      }

      const success = makeMove(
        game,
        message.from,
        message.to,
        message.promotion as
          | typeof promotionValues[number]
          | undefined
      );

      if (!success) {
        send(socket, {
          type: "error",
          action: "move",
          gameId: managedGame.id,
          message: "Недопустимый ход."
        });
        return;
      }

      if (currentManagedGame.isActive) {
        await advanceManagedGameClock(
          currentManagedGame.id,
          color,
          moveReceivedAt,
          Date.now()
        );
      }

      // Игрок отменяет собственный план любым фактическим ходом.
      const currentPlans = plannedMoves.get(currentManagedGame.id);
      if (currentPlans) {
        delete currentPlans[color];
      }

      // Предложение действует до ответа или хода игрока,
      // которому оно адресовано.
      if (
        currentManagedGame.drawOfferBy !== null &&
        currentManagedGame.drawOfferBy !== color
      ) {
        const offererColor = currentManagedGame.drawOfferBy;
        await setManagedGameDrawOffer(currentManagedGame.id, null);

        for (const offererSocket of getGameConnections(currentManagedGame.id, offererColor)) {
          send(offererSocket, {
            type: "draw_offer_expired",
            gameId: currentManagedGame.id
          });
        }
      }

      await saveManagedGames();

      // Игровые часы запускаются после первого хода каждого игрока.
      if (
        !currentManagedGame.isActive &&
        hasEachPlayerMadeAtLeastMoves(
          currentManagedGame,
          MIN_MOVES_PER_PLAYER_TO_START_CLOCKS
        )
      ) {
        await activateManagedGame(currentManagedGame.id);
      }

      // После каждого хода проверяем план следующего игрока.
      // Цикл обрабатывает максимум два плана: по одному от каждого игрока.
      let executedPremoves = 0;
      while (!game.winner && executedPremoves < 2) {
        const nextColor = game.currentTurn;
        const plans = plannedMoves.get(currentManagedGame.id);
        const queuedMove = plans?.[nextColor];
        if (!queuedMove) break;

        // Снимаем план до проверки: он выполняется только один раз.
        if (plans) {
          delete plans[nextColor];
          if (Object.keys(plans).length === 0) {
            plannedMoves.delete(currentManagedGame.id);
          }
        }

        const isStillLegal = canMakeMove(
          game,
          queuedMove.from,
          queuedMove.to,
          queuedMove.promotion
        );

        if (!isStillLegal) {
          for (const premoveSocket of getGameConnections(currentManagedGame.id, nextColor)) {
            send(premoveSocket, {
              type: "premove_cancelled",
              gameId: currentManagedGame.id,
              reason: "Запланированный ход больше невозможен."
            });
          }
          break;
        }

        const executed = makeMove(
          game,
          queuedMove.from,
          queuedMove.to,
          queuedMove.promotion
        );
        if (!executed) break;

        // Автоматический premove адресата считается его ходом и
        // отклоняет ожидающее предложение ничьей так же, как обычный ход.
        if (
          currentManagedGame.drawOfferBy !== null &&
          currentManagedGame.drawOfferBy !== nextColor
        ) {
          const offererColor = currentManagedGame.drawOfferBy;
          await setManagedGameDrawOffer(currentManagedGame.id, null);

          for (const offererSocket of getGameConnections(currentManagedGame.id, offererColor)) {
            send(offererSocket, {
              type: "draw_offer_expired",
              gameId: currentManagedGame.id
            });
          }
        }

        if (currentManagedGame.isActive) {
          await advanceManagedGameClock(
            currentManagedGame.id,
            nextColor,
            Date.now()
          );
        }
        await saveManagedGames();

        if (
          !currentManagedGame.isActive &&
          hasEachPlayerMadeAtLeastMoves(
            currentManagedGame,
            MIN_MOVES_PER_PLAYER_TO_START_CLOCKS
          )
        ) {
          await activateManagedGame(currentManagedGame.id);
        }

        for (const premoveSocket of getGameConnections(currentManagedGame.id, nextColor)) {
          send(premoveSocket, {
            type: "premove_executed",
            gameId: currentManagedGame.id
          });
        }

        executedPremoves++;
        log(
          `${nextColor}: premove ` +
          `${queuedMove.from.row},${queuedMove.from.col} -> ` +
          `${queuedMove.to.row},${queuedMove.to.col}`
        );

        if (game.winner) {
          const completed = await completeManagedGame(
            currentManagedGame.id
          );
          if (completed) {
            await finalizeCompletedGame(currentManagedGame.id);
          }
        }
      }

      log(
        `${color}: ` +
        `${message.from.row},${message.from.col} -> ` +
        `${message.to.row},${message.to.col}`
      );

      if (game.winner) {
        const completed = await completeManagedGame(
          currentManagedGame.id
        );

        if (completed) {
          try {
            await finalizeCompletedGame(currentManagedGame.id);
          } catch (error) {
            logError("Не удалось записать результат партии:", error);
            send(socket, {
              type: "error",
              message: "Партия завершена, но не удалось сохранить статистику. Сообщите об этой ошибке."
            });
          }
        }
      }

      // После обычного хода и возможной цепочки premove уведомляем игрока,
      // которому в итоге перешёл ход. Ошибка push-провайдера не блокирует партию.
      if (!currentManagedGame.completedAt && !game.winner) {
        const nextTurnUserId = game.currentTurn === "white"
          ? currentManagedGame.whitePlayerId
          : currentManagedGame.blackPlayerId;
        const nextTurnOpponentNickname = game.currentTurn === "white"
          ? currentManagedGame.blackNickname
          : currentManagedGame.whiteNickname;
        const nextTurnProfile = await getProfile(nextTurnUserId);
        if (nextTurnProfile?.notificationsEnabled === true) {
          void sendTurnPush(
            nextTurnUserId,
            currentManagedGame.id,
            nextTurnOpponentNickname,
            currentManagedGame.mode
          ).catch(error => {
            logError("Ошибка отправки уведомления о ходе:", error);
          });
        }
      }

      sendGameState(currentManagedGame.id);
      // Обновляем время последнего хода в рейтинге у всех подключённых игроков.
      await broadcastOnlinePlayers();
    });

    return;
    })().catch(error => {
      // Ошибка одного запроса не должна превращаться в unhandledRejection
      // и завершать весь процесс Node.js.
      logError("Необработанная ошибка при обработке WebSocket-сообщения:", error);
      send(socket, {
        type: "error",
        message: "Внутренняя ошибка сервера. Повторите действие."
      });
    }).finally(() => {
      if (tracksUserOperation && operationUserId !== null) {
        finishUserOperation(operationUserId);
      }
    });
  });

  // ------------------------------------------------
  // Отключение пользователя
  // ------------------------------------------------

  socket.on("close", () => {
    void (async () => {
    if (!userId) {
      return;
    }

    // Закрытие вкладки/соединения автоматически убирает её из общего чата.
    leaveGlobalChat(userId, socket);

    const currentOnlineUser = onlineUsers.get(userId);
    if (!currentOnlineUser || !currentOnlineUser.sockets.has(socket)) return;

    currentOnlineUser.sockets.delete(socket);
    if (currentOnlineUser.sockets.size > 0 && currentOnlineUser.socket === socket) {
      currentOnlineUser.socket = currentOnlineUser.sockets.values().next().value!;
    }

    try {
      for (const managedGame of getPlayerManagedGames(userId)) {
        const disconnectedColor = getPlayerColor(managedGame, userId);
        const opponentColor: Color | null = disconnectedColor
          ? (disconnectedColor === "white" ? "black" : "white")
          : null;
        disconnectPlayerFromGame(managedGame.id, socket);
        if (opponentColor && disconnectedColor) {
          const opponentSockets = getGameConnections(managedGame.id, opponentColor);
          const stillConnected = getGameConnections(managedGame.id, disconnectedColor).length > 0;
          const nickname = disconnectedColor === "white"
            ? managedGame.whiteNickname
            : managedGame.blackNickname;
          for (const opponentSocket of opponentSockets) {
            send(opponentSocket, {
              type: "opponent_connection",
              gameId: managedGame.id,
              status: stillConnected ? "connected" : "disconnected",
              playerColor: disconnectedColor,
              nickname
            });
          }
        }
      }
    } finally {
      if (getOnlineSockets(userId).length === 0) {
        onlineUsers.delete(userId);
        log("Все устройства пользователя отключились.");
        await broadcastOnlinePlayers();
      }
    }
    })().catch(error => {
      logError("Необработанная ошибка при очистке WebSocket-соединения:", error);
    });
  });

  socket.on("error", (error) => {
    log("Ошибка WebSocket:", error.message);
  });
});

// --------------------------------------------------
// Запуск сервера
// --------------------------------------------------

let clockCheckRunning = false;

// В production используется интервал 30 секунд; тест может задать короткий интервал.
const configuredHeartbeatInterval = Number(
  process.env.DARK_CHESS_HEARTBEAT_INTERVAL_MS
);
const heartbeatIntervalMs =
  Number.isFinite(configuredHeartbeatInterval) &&
  configuredHeartbeatInterval > 0
    ? configuredHeartbeatInterval
    : 30_000;

initializeAccountActivityTracking()
  .then(async updated => {
    if (updated > 0) {
      log("Добавлена дата последней активности для старых аккаунтов:", updated);
    }
    await initializeGameManager();
  })
  .then(async () => {
    const resumedDeletions = await resumePendingAccountDeletions(prepareAccountForDeletion);
    if (resumedDeletions > 0) {
      log("Завершено прерванных удалений аккаунтов:", resumedDeletions);
    }
    await purgeInactiveAccounts();
    // Завершённые партии могли сохраниться перед сбоем, но не успеть
    // попасть в архив и/или статистику. Повторяем финализацию до открытия
    // сервера игрокам; запись рейтинга защищена gameId от дублирования.
    for (const game of getAllManagedGames()) {
      if (!game.completedAt) continue;

      try {
        // При запуске проверяем и восстанавливаем старые результаты без повторного лога.
        await finalizeCompletedGame(game.id, false);
      } catch (error) {
        logError(
          "Не удалось восстановить результат завершённой партии:",
          error
        );
      }
    }

    httpServer.listen(3000, () => {
      log("Шахматный сервер запущен на порту 3000");

      // Heartbeat обнаруживает оборванные сетевые соединения.
      // После terminate срабатывает обычная очистка и клиент может войти снова.
      // Recheck inactivity daily; all dates are measured by the server.
      setInterval(() => {
        void purgeInactiveAccounts().catch(error => {
          logError("Ошибка очистки неактивных аккаунтов:", error);
        });
      }, 24 * 60 * 60 * 1000);

      setInterval(() => {
        for (const socket of wss.clients) {
          if (socket.readyState !== WebSocket.OPEN) {
            socket.terminate();
            continue;
          }

          if (!aliveSockets.has(socket)) {
            socket.terminate();
            continue;
          }

          aliveSockets.delete(socket);
          socket.ping();
        }
      }, heartbeatIntervalMs);

      setInterval(async () => {
        if (clockCheckRunning) return;
        clockCheckRunning = true;

        try {
          for (const listedGame of getAllManagedGames()) {
            await withGameOperationLock(listedGame.id, async () => {
              // Если ход уже пришёл и ждёт своей очереди, не объявляем
              // поражение по таймеру раньше обработки этого хода.
              if ((pendingMoveCounts.get(listedGame.id) ?? 0) > 0) {
                return;
              }

              const managedGame = getManagedGame(listedGame.id);
              if (!managedGame || managedGame.completedAt) {
                return;
              }

              if (!managedGame.isActive) {
                return;
              }

              const timeoutCheckAt = Date.now();
              const expired = await expireManagedGameIfNeeded(
                managedGame.id,
                timeoutCheckAt
              );

              if (expired) {
                await completeManagedGame(managedGame.id);
                await finalizeCompletedGame(managedGame.id);
                sendGameState(managedGame.id);
                await broadcastOnlinePlayers();
              } else {
                sendGameClock(managedGame.id);
              }
            });
          }
        } catch (error) {
          logError("Ошибка обновления игровых часов:", error);
        } finally {
          clockCheckRunning = false;
        }
      }, 1000);
    });
  })
  .catch((error) => {
    logError("Не удалось восстановить партии:", error);
    process.exitCode = 1;
  });