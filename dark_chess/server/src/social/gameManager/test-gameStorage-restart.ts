import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const TEST_DIRECTORY = process.argv[3];
const TEST_WHITE = "restart-test-white";
const TEST_BLACK = "restart-test-black";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const mode = process.argv[2];

  if (!TEST_DIRECTORY || !["write", "read"].includes(mode)) {
    throw new Error(
      "Использование: test-gameStorage-restart.ts write|read TEST_DIRECTORY"
    );
  }

  process.env.DARK_CHESS_DATA_DIR = join(TEST_DIRECTORY, "data");

  const manager = await import("./gameManager");
  const engine = await import("../../engine/game");

  if (mode === "write") {
    await manager.initializeGameManager();

    assert(
      manager.getPlayerManagedGames(TEST_WHITE).length === 0,
      "Тестовая папка не содержит предыдущую тестовую партию"
    );

    const game = await manager.createManagedGame(
      TEST_WHITE,
      TEST_BLACK,
      "Тестовые белые",
      "Тестовые чёрные",
      "blitz",
      5
    );

    console.log("Создана тестовая партия:", game.id);

    const moves = [
      [{ row: 6, col: 4 }, { row: 4, col: 4 }],
      [{ row: 1, col: 4 }, { row: 3, col: 4 }],
      [{ row: 7, col: 6 }, { row: 5, col: 5 }],
      [{ row: 0, col: 1 }, { row: 2, col: 2 }]
    ] as const;

    for (const [from, to] of moves) {
      assert(
        engine.makeMove(game.state, from, to),
        `Ход ${from.row},${from.col} -> ${to.row},${to.col} выполнен`
      );
    }

    assert(
      game.state.history.length === 1 + 2 * manager.MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION,
      "История содержит начальную позицию и по два хода каждого игрока"
    );

    const activated = await manager.activateManagedGame(game.id);

    assert(activated?.isActive === true, "Партия активирована");

    game.whiteTimeRemainingMs = 240_000;
    game.blackTimeRemainingMs = 300_000;
    game.turnStartedAt = new Date(Date.now() - 15_000).toISOString();

    const offeredDraw = await manager.setManagedGameDrawOffer(game.id, "white");
    assert(
      offeredDraw?.drawOfferBy === "white",
      "Предложение ничьей сохранено перед перезапуском сервера"
    );

    await manager.saveManagedGames();

    const saved = await manager.getManagedGame(game.id);

    assert(
      saved !== null && saved.turnStartedAt !== null,
      "Время начала текущего хода сохранено"
    );

    const correspondence = await manager.createManagedGame(
      "restart-test-correspondence-white",
      "restart-test-correspondence-black",
      "Заочные белые",
      "Заочные чёрные",
      "correspondence",
      3
    );

    const correspondenceMoves = [
      [{ row: 6, col: 4 }, { row: 4, col: 4 }],
      [{ row: 1, col: 4 }, { row: 3, col: 4 }],
      [{ row: 7, col: 6 }, { row: 5, col: 5 }],
      [{ row: 0, col: 1 }, { row: 2, col: 2 }]
    ] as const;

    for (const [from, to] of correspondenceMoves) {
      assert(
        engine.makeMove(correspondence.state, from, to),
        "Ход заочной партии записан перед перезапуском"
      );
    }

    await manager.activateManagedGame(correspondence.id);
    correspondence.whiteTimeRemainingMs = 3 * 86_400_000;
    correspondence.blackTimeRemainingMs = 3 * 86_400_000;
    correspondence.turnStartedAt = new Date(Date.now() - 15_000).toISOString();
    await manager.saveManagedGames();

    const completedGame = await manager.createManagedGame(
      "restart-test-completed-white",
      "restart-test-completed-black",
      "Завершённые белые",
      "Завершённые чёрные",
      "blitz",
      5
    );
    const completedMoves = [
      [{ row: 6, col: 4 }, { row: 4, col: 4 }],
      [{ row: 1, col: 4 }, { row: 3, col: 4 }],
      [{ row: 7, col: 6 }, { row: 5, col: 5 }],
      [{ row: 0, col: 1 }, { row: 2, col: 2 }]
    ] as const;
    for (const [from, to] of completedMoves) {
      assert(
        engine.makeMove(completedGame.state, from, to),
        "Ход завершённой тестовой партии записан"
      );
    }
    await manager.activateManagedGame(completedGame.id);
    assert(
      completedGame.turnStartedAt !== null,
      "Часы завершённой тестовой партии были запущены до ничьей"
    );
    await manager.setManagedGameDrawOffer(completedGame.id, "black");
    const finished = await manager.finishManagedGame(
      completedGame.id,
      null,
      "draw_agreed"
    );
    assert(
      finished !== null &&
      finished.completedAt !== null &&
      finished.completionReason === "draw_agreed" &&
      finished.drawOfferBy === null &&
      finished.turnStartedAt === null,
      "При завершении ничьей ожидающее предложение очищено, часы остановлены"
    );

    const storagePath = join(TEST_DIRECTORY, "data", "active-games.json");
    const storedGames = JSON.parse(await readFile(storagePath, "utf8")) as any[];
    const damagedGame = JSON.parse(JSON.stringify(game));
    damagedGame.id = "restart-test-damaged-clock";
    damagedGame.whitePlayerId = "restart-test-damaged-white";
    damagedGame.blackPlayerId = "restart-test-damaged-black";
    damagedGame.whiteTimeRemainingMs = -500;
    damagedGame.blackTimeRemainingMs = null;
    damagedGame.turnStartedAt = "not-a-valid-date";
    storedGames.push(damagedGame);

    const expiredGame = JSON.parse(JSON.stringify(game));
    expiredGame.id = "restart-test-expired-clock";
    expiredGame.whitePlayerId = "restart-test-expired-white";
    expiredGame.blackPlayerId = "restart-test-expired-black";
    expiredGame.whiteTimeRemainingMs = 30_000;
    expiredGame.blackTimeRemainingMs = 300_000;
    expiredGame.turnStartedAt = new Date(Date.now() - 31_000).toISOString();
    storedGames.push(expiredGame);

    const waitingGame = JSON.parse(JSON.stringify(game));
    waitingGame.id = "restart-test-waiting-game";
    waitingGame.whitePlayerId = "restart-test-waiting-white";
    waitingGame.blackPlayerId = "restart-test-waiting-black";
    waitingGame.isActive = false;
    waitingGame.startedAt = null;
    waitingGame.turnStartedAt = null;
    waitingGame.state.history = [waitingGame.state.history[0]];
    waitingGame.state.currentTurn = "white";
    storedGames.push(waitingGame);

    const legacyReadyGame = JSON.parse(JSON.stringify(game));
    legacyReadyGame.id = "restart-test-legacy-ready";
    legacyReadyGame.whitePlayerId = "restart-test-legacy-white";
    legacyReadyGame.blackPlayerId = "restart-test-legacy-black";
    legacyReadyGame.isActive = false;
    legacyReadyGame.startedAt = null;
    legacyReadyGame.turnStartedAt = null;
    legacyReadyGame.state.history = legacyReadyGame.state.history.slice(0, 3);
    legacyReadyGame.state.currentTurn = "white";
    storedGames.push(legacyReadyGame);

    await writeFile(storagePath, JSON.stringify(storedGames), "utf8");

    console.log("\nWRITE PASS: данные записаны.");
    console.log("Теперь этот процесс можно завершить.");
    return;
  }

  const storagePath = join(TEST_DIRECTORY, "data", "active-games.json");
  const persistedGames = JSON.parse(await readFile(storagePath, "utf8")) as any[];
  const persistedCompleted = persistedGames.find(
    game => game.whitePlayerId === "restart-test-completed-white"
  );

  assert(
    persistedCompleted !== undefined &&
    persistedCompleted.completedAt !== null &&
    persistedCompleted.completionReason === "draw_agreed" &&
    persistedCompleted.drawOfferBy === null &&
    persistedCompleted.turnStartedAt === null,
    "Завершённая ничья сохранена без предложения и без работающих часов"
  );

  await manager.initializeGameManager();

  assert(
    manager.getPlayerManagedGames("restart-test-completed-white").length === 0,
    "Завершённая партия не возвращается в список активных после перезапуска"
  );

  assert(
    manager.getAllManagedGames().some(
      game => game.whitePlayerId === "restart-test-completed-white" &&
        game.completedAt !== null
    ),
    "Завершённая партия остаётся доступной для восстановления архива и статистики"
  );

  const games = manager.getPlayerManagedGames(TEST_WHITE);

  assert(
    games.length === 1,
    "После нового запуска найдена ровно одна тестовая партия"
  );

  const correspondence = manager.getPlayerManagedGames(
    "restart-test-correspondence-white"
  )[0] ?? null;

  assert(
    correspondence !== null &&
    correspondence.mode === "correspondence" &&
    correspondence.whiteTimeRemainingMs === 3 * 86_400_000,
    "Остаток трёхдневного срока заочного хода сохранён при перезапуске"
  );

  assert(
    correspondence !== null &&
    correspondence.turnStartedAt !== null &&
    Number.isFinite(Date.parse(correspondence.turnStartedAt)),
    "Метка начала заочного хода сохранена при перезапуске"
  );

  const correspondenceClock = correspondence
    ? manager.getManagedGameClock(correspondence.id)
    : null;
  const correspondenceElapsed = correspondence?.turnStartedAt
    ? Math.max(0, Date.now() - Date.parse(correspondence.turnStartedAt))
    : 0;

  assert(
    correspondenceClock !== null &&
    Math.abs(
      correspondenceClock.whiteTimeRemainingMs -
      Math.max(0, 3 * 86_400_000 - correspondenceElapsed)
    ) < 1000,
    "Заочные часы продолжают отсчёт во время перезапуска сервера"
  );

  const expiredDuringRestart = await manager.expireManagedGameIfNeeded(
    "restart-test-expired-clock",
    Date.now()
  );
  const expiredAfterRestart = manager.getManagedGame("restart-test-expired-clock");

  assert(
    expiredDuringRestart &&
    expiredAfterRestart?.state.winner === "black" &&
    expiredAfterRestart.completionReason === "timeout" &&
    expiredAfterRestart.whiteTimeRemainingMs === 0 &&
    expiredAfterRestart.completedAt !== null,
    "Если время истекло во время перезапуска, после восстановления фиксируется флаг"
  );

  const damaged = manager.getManagedGame("restart-test-damaged-clock");

  const restoredWaiting = manager.getManagedGame("restart-test-waiting-game");
  assert(
    restoredWaiting !== null && restoredWaiting.isActive === false,
    "Партия без первых ходов сохраняется после перезапуска без срока удаления"
  );

  const restoredLegacyReady = manager.getManagedGame("restart-test-legacy-ready");
  assert(
    restoredLegacyReady !== null &&
    restoredLegacyReady.isActive === true &&
    restoredLegacyReady.turnStartedAt !== null,
    "Старая партия с первым ходом каждого игрока восстанавливается уже с работающими часами"
  );

  assert(
    damaged !== null &&
    damaged.whiteTimeRemainingMs === 300_000 &&
    damaged.blackTimeRemainingMs === 300_000,
    "Повреждённые значения остатка времени заменены длительностью партии"
  );

  assert(
    damaged !== null &&
    damaged.turnStartedAt !== null &&
    Number.isFinite(Date.parse(damaged.turnStartedAt)),
    "Повреждённая метка хода заменена корректным временем восстановления"
  );

  const restored = games[0];
  const savedOriginal = persistedGames.find(
    game => game.id === restored.id
  );

  assert(
    savedOriginal !== undefined &&
      JSON.stringify(restored.state.history) ===
        JSON.stringify(savedOriginal.state.history),
    "Все снимки доски, ходы и метаданные истории точно сохранены после перезапуска"
  );

  assert(
    restored.whitePlayerId === TEST_WHITE &&
    restored.blackPlayerId === TEST_BLACK,
    "Игроки восстановлены"
  );

  assert(restored.isActive === true, "Активное состояние партии восстановлено");

  assert(
    restored.drawOfferBy === "white",
    "Ожидающее предложение ничьей восстановлено после перезапуска сервера"
  );

  assert(
    restored.state.history.length === 1 + 2 * manager.MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION,
    "История всех ходов обоих игроков восстановлена"
  );

  assert(
    restored.state.currentTurn === "white",
    "Очередь хода восстановлена"
  );

  assert(
    restored.turnStartedAt !== null,
    "Метка времени текущего хода восстановлена"
  );

  const clock = manager.getManagedGameClock(restored.id);

  assert(
    clock !== null && clock.isRunning,
    "Игровые часы продолжают работать"
  );

  const elapsedMs = Math.max(
    0,
    Date.now() - Date.parse(restored.turnStartedAt!)
  );

  const expectedWhiteTime = Math.max(0, 240_000 - elapsedMs);

  assert(
    clock !== null &&
    Math.abs(clock.whiteTimeRemainingMs - expectedWhiteTime) < 1000,
    "Время белых продолжило отсчёт с учётом времени перезапуска"
  );

  console.log("\nREAD PASS: восстановление после перезапуска подтверждено.");
  console.log("Осталось у белых:", clock?.whiteTimeRemainingMs, "мс");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
