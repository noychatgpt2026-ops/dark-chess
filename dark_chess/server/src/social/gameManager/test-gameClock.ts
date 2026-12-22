import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
  console.log(`PASS: ${message}`);
}

async function createActiveGame(
  manager: typeof import("./gameManager"),
  engine: typeof import("../../engine/game"),
  mode: "blitz" | "correspondence",
  duration: number,
  suffix: string
) {
  const game = await manager.createManagedGame(
    `clock-white-${suffix}`,
    `clock-black-${suffix}`,
    "Тестовые белые",
    "Тестовые чёрные",
    mode,
    duration
  );

  const moves = [
    [{ row: 6, col: 4 }, { row: 4, col: 4 }],
    [{ row: 1, col: 4 }, { row: 3, col: 4 }],
    [{ row: 7, col: 6 }, { row: 5, col: 5 }],
    [{ row: 0, col: 1 }, { row: 2, col: 2 }]
  ] as const;

  for (const [from, to] of moves) {
    assert(
      engine.makeMove(game.state, from, to),
      `Подготовительный ход ${from.row},${from.col} -> ${to.row},${to.col}`
    );
  }

  const activated = await manager.activateManagedGame(game.id);
  assert(activated?.isActive === true, `Партия ${mode} активирована`);
  return game;
}

async function run(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-clock-"));
  process.env.DARK_CHESS_DATA_DIR = directory;

  try {
    const manager = await import("./gameManager");
    const engine = await import("../../engine/game");
    await manager.initializeGameManager();

    const blitz = await createActiveGame(
      manager, engine, "blitz", 5, "blitz"
    );
    const blitzStart = Date.parse(blitz.turnStartedAt!);

    const whiteClock = manager.getManagedGameClock(
      blitz.id,
      blitzStart + 15_000
    );
    assert(
      whiteClock?.whiteTimeRemainingMs === 285_000,
      "Блиц списывает время белых по серверной метке времени"
    );

    assert(
      engine.makeMove(blitz.state, { row: 7, col: 1 }, { row: 5, col: 2 }),
      "Белые делают первый ход после активации"
    );

    await manager.advanceManagedGameClock(
      blitz.id,
      "white",
      blitzStart + 20_000
    );

    const blackClock = manager.getManagedGameClock(
      blitz.id,
      blitzStart + 35_000
    );
    assert(
      blackClock?.currentTurn === "black" &&
      blackClock.blackTimeRemainingMs === 285_000,
      "После хода запускаются часы чёрных"
    );

    const expired = await manager.expireManagedGameIfNeeded(
      blitz.id,
      blitzStart + 320_001
    );
    const expiredGame = manager.getManagedGame(blitz.id);
    assert(expired, "Сервер фиксирует истечение времени без подключения игроков");
    assert(
      expiredGame?.state.winner === "white" &&
      expiredGame.completionReason === "timeout" &&
      expiredGame.blackTimeRemainingMs === 0,
      "При истечении времени победа присуждается сопернику"
    );

    // Граничный случай: ход, полученный за 1 мс до дедлайна,
    // должен быть принят и списать ровно прошедшее время.
    const lastMillisecondGame = await createActiveGame(
      manager, engine, "blitz", 5, "last-millisecond"
    );
    const lastMillisecondStart = Date.parse(
      lastMillisecondGame.turnStartedAt!
    );
    const beforeDeadline = lastMillisecondStart + 300_000 - 1;

    assert(
      !(await manager.expireManagedGameIfNeeded(
        lastMillisecondGame.id,
        beforeDeadline
      )),
      "За 1 мс до дедлайна флаг ещё не объявляется"
    );

    assert(
      engine.makeMove(
        lastMillisecondGame.state,
        { row: 6, col: 3 },
        { row: 4, col: 3 }
      ),
      "Ход за 1 мс до дедлайна принимается"
    );

    // Имитируем задержку очереди сервера: ход получен за 1 мс до
    // дедлайна, но обработан только через 5 секунд после него.
    const processedAt = beforeDeadline + 5_000;

    await manager.advanceManagedGameClock(
      lastMillisecondGame.id,
      "white",
      beforeDeadline,
      processedAt
    );

    const lastMillisecondClock = manager.getManagedGameClock(
      lastMillisecondGame.id,
      processedAt
    );
    assert(
      lastMillisecondClock?.whiteTimeRemainingMs === 1 &&
      lastMillisecondClock.currentTurn === "black" &&
      lastMillisecondClock.blackTimeRemainingMs === 300_000,
      "Задержка очереди не списывает время белых сверх момента получения хода и не отнимает время у чёрных"
    );

    const clockAfterFiveSeconds = manager.getManagedGameClock(
      lastMillisecondGame.id,
      processedAt + 5_000
    );
    assert(
      clockAfterFiveSeconds?.blackTimeRemainingMs === 295_000,
      "Часы чёрных начинают идти только после фактической обработки хода"
    );

    // Ровно на дедлайне ход уже опоздал: флаг должен быть зафиксирован.
    const deadlineGame = await createActiveGame(
      manager, engine, "blitz", 5, "exact-deadline"
    );
    const deadlineStart = Date.parse(deadlineGame.turnStartedAt!);
    const expiredAtDeadline = await manager.expireManagedGameIfNeeded(
      deadlineGame.id,
      deadlineStart + 300_000
    );
    const deadlineResult = manager.getManagedGame(deadlineGame.id);

    assert(
      expiredAtDeadline,
      "Ровно в момент дедлайна сервер фиксирует флаг"
    );
    assert(
      deadlineResult?.state.winner === "black" &&
      deadlineResult.completionReason === "timeout" &&
      deadlineResult.whiteTimeRemainingMs === 0,
      "При точном дедлайне победа присуждается сопернику"
    );

    const correspondence = await createActiveGame(
      manager, engine, "correspondence", 3, "correspondence"
    );
    const correspondenceStart = Date.parse(
      correspondence.turnStartedAt!
    );
    const correspondenceClock = manager.getManagedGameClock(
      correspondence.id,
      correspondenceStart + 86_400_000
    );

    assert(
      correspondenceClock?.whiteTimeRemainingMs === 172_800_000,
      "Заочные часы списывают сутки из трёхдневного срока"
    );

    const correspondenceMoveAt = correspondenceStart + 86_400_000;
    assert(
      engine.makeMove(
        correspondence.state,
        { row: 6, col: 3 },
        { row: 4, col: 3 }
      ),
      "Белые выполняют ход в заочной партии"
    );
    await manager.advanceManagedGameClock(
      correspondence.id,
      "white",
      correspondenceMoveAt
    );

    const nextCorrespondenceClock = manager.getManagedGameClock(
      correspondence.id,
      correspondenceMoveAt + 86_400_000
    );
    assert(
      nextCorrespondenceClock?.currentTurn === "black" &&
      nextCorrespondenceClock.blackTimeRemainingMs === 172_800_000 &&
      nextCorrespondenceClock.whiteTimeRemainingMs === 259_200_000,
      "После хода соперник получает полный трёхдневный срок на свой ход"
    );

    const correspondenceExpired = await manager.expireManagedGameIfNeeded(
      correspondence.id,
      correspondenceMoveAt + 3 * 86_400_000
    );
    const correspondenceResult = manager.getManagedGame(correspondence.id);
    assert(
      correspondenceExpired &&
      correspondenceResult?.state.winner === "white" &&
      correspondenceResult.completionReason === "timeout",
      "Заочный ход завершается по флагу ровно по истечении трёх дней"
    );

    console.log("\\nВсе тесты серверных часов пройдены.");
  } finally {
    await rm(directory, { recursive: true, force: true });
    delete process.env.DARK_CHESS_DATA_DIR;
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
