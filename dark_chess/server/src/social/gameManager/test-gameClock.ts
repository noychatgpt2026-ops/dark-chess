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
