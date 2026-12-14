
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

  process.chdir(TEST_DIRECTORY);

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
      game.state.history.length === 5,
      "История содержит начальную позицию и четыре хода"
    );

    const activated = await manager.activateManagedGame(game.id);

    assert(activated?.isActive === true, "Партия активирована");

    game.whiteTimeRemainingMs = 240_000;
    game.blackTimeRemainingMs = 300_000;
    game.turnStartedAt = new Date(Date.now() - 15_000).toISOString();

    await manager.saveManagedGames();

    const saved = await manager.getManagedGame(game.id);

    assert(
      saved !== null && saved.turnStartedAt !== null,
      "Время начала текущего хода сохранено"
    );

    console.log("\nWRITE PASS: данные записаны.");
    console.log("Теперь этот процесс можно завершить.");
    return;
  }

  await manager.initializeGameManager();

  const games = manager.getPlayerManagedGames(TEST_WHITE);

  assert(
    games.length === 1,
    "После нового запуска найдена ровно одна тестовая партия"
  );

  const restored = games[0];

  assert(
    restored.whitePlayerId === TEST_WHITE &&
    restored.blackPlayerId === TEST_BLACK,
    "Игроки восстановлены"
  );

  assert(restored.isActive === true, "Активное состояние партии восстановлено");

  assert(
    restored.state.history.length === 5,
    "История всех четырёх ходов восстановлена"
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
