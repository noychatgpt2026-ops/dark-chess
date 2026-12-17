import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function rejects(operation: () => Promise<unknown>): Promise<boolean> {
  try {
    await operation();
    return false;
  } catch {
    return true;
  }
}

async function run(): Promise<void> {
  const originalDataDirectory = process.env.DARK_CHESS_DATA_DIR;
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-archive-"));

  try {
    process.env.DARK_CHESS_DATA_DIR = join(directory, "data");
    const archive = await import("./completedGames");
    const engine = await import("../engine/game");

    const game = engine.createGame();
    assert(
      engine.makeMove(game, { row: 6, col: 4 }, { row: 4, col: 4 }) &&
        engine.makeMove(game, { row: 1, col: 4 }, { row: 3, col: 4 }),
      "Тестовая партия содержит ходы обоих игроков"
    );

    const completedAt = new Date().toISOString();
    const archived = {
      id: "archive-test-game",
      mode: "blitz" as const,
      whitePlayerId: "archive-white",
      blackPlayerId: "archive-black",
      whiteNickname: "Белые",
      blackNickname: "Чёрные",
      winnerId: "archive-white",
      result: "white_win" as const,
      completionReason: "king_captured" as const,
      createdAt: completedAt,
      startedAt: completedAt,
      completedAt,
      finalGame: game,
      movesCount: game.history.length - 1
    };

    await archive.saveCompletedGame(archived);

    const byId = await archive.getCompletedGame(archived.id);
    assert(
      byId !== null &&
        byId.winnerId === "archive-white" &&
        byId.result === "white_win" &&
        byId.completionReason === "king_captured",
      "Архив возвращает результат и причину завершения партии"
    );
    assert(
      byId?.movesCount === 2 &&
        JSON.stringify(byId.finalGame.history) === JSON.stringify(game.history),
      "Архив сохраняет полную историю и число ходов"
    );

    const whiteGames = await archive.getPlayerGames("archive-white");
    const blackGames = await archive.getPlayerGames("archive-black");
    const unrelatedGames = await archive.getPlayerGames("other-player");

    assert(
      whiteGames.length === 1 && blackGames.length === 1 &&
        unrelatedGames.length === 0,
      "Партия доступна обоим участникам и скрыта от посторонних"
    );
    assert(
      await rejects(() => archive.saveCompletedGame(archived)),
      "Повторное сохранение той же партии не создаёт дубликат"
    );
    assert(
      (await archive.getAllCompletedGames()).length === 1,
      "В архиве остаётся ровно одна запись партии"
    );

    const concurrentGame = {
      ...archived,
      id: "archive-concurrent-game"
    };
    const concurrentSaves = await Promise.allSettled([
      archive.saveCompletedGame(concurrentGame),
      archive.saveCompletedGame(concurrentGame)
    ]);
    assert(
      concurrentSaves.filter(result => result.status === "fulfilled").length === 1 &&
        concurrentSaves.filter(result => result.status === "rejected").length === 1,
      "Одновременное сохранение одной партии не создаёт дубликат"
    );
    assert(
      (await archive.getAllCompletedGames()).filter(
        item => item.id === concurrentGame.id
      ).length === 1,
      "После параллельной записи в архиве хранится одна копия партии"
    );

    console.log("\\nВсе тесты архива завершённых партий пройдены.");
  } finally {
    if (originalDataDirectory === undefined) {
      delete process.env.DARK_CHESS_DATA_DIR;
    } else {
      process.env.DARK_CHESS_DATA_DIR = originalDataDirectory;
    }
    await rm(directory, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
