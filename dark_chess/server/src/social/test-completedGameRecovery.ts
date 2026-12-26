import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const mode = process.argv[2];
  const testDirectory = process.argv[3];

  if (!testDirectory || (mode !== "write" && mode !== "read")) {
    throw new Error(
      "Использование: test-completedGameRecovery.ts write|read TEST_DIRECTORY"
    );
  }

  process.env.DARK_CHESS_DATA_DIR = join(testDirectory, "data");
  const archive = await import("./completedGames");

  const gameId = "recovery-after-archive-game";
  const completedAt = "2026-01-02T03:04:05.000Z";
  const game = {
    id: gameId,
    mode: "blitz" as const,
    whitePlayerId: "recovery-white",
    blackPlayerId: "recovery-black",
    whiteNickname: "Белые",
    blackNickname: "Чёрные",
    winnerId: "recovery-white",
    result: "white_win" as const,
    completionReason: "king_captured" as const,
    createdAt: completedAt,
    startedAt: completedAt,
    completedAt,
    finalGame: {
      board: [],
      currentTurn: "black",
      winner: "white",
      history: []
    } as any,
    movesCount: 0
  };

  if (mode === "write") {
    await archive.saveCompletedGame(game);
    assert(
      (await archive.getCompletedGame(gameId)) !== null,
      "Архив партии сохранён до имитации аварийного завершения"
    );
    console.log("\\nWRITE PASS: имитация остановлена между архивом и рейтингом.");
    return;
  }

  const recoveredArchive = await archive.getCompletedGame(gameId);
  assert(
    recoveredArchive !== null &&
      recoveredArchive.winnerId === "recovery-white",
    "После перезапуска ранее сохранённая партия найдена в архиве"
  );

  const statistics = await import("./statistics");
  const first = await statistics.recordHeadToHeadResult(
    "recovery-white",
    "recovery-black",
    gameId,
    "blitz",
    "white"
  );

  assert(
    first.whiteChange === 16 && first.blackChange === -16,
    "После восстановления недостающая запись рейтинга выполнена"
  );

  const retry = await statistics.recordHeadToHeadResult(
    "recovery-white",
    "recovery-black",
    gameId,
    "blitz",
    "white"
  );
  const [white, black] = await Promise.all([
    statistics.getStatistics("recovery-white"),
    statistics.getStatistics("recovery-black")
  ]);

  assert(
    retry.whiteChange === 16 && retry.blackChange === -16 &&
      white.blitz.played === 1 && black.blitz.played === 1 &&
      white.blitz.rating === 1216 && black.blitz.rating === 1184,
    "Повторная финализация после восстановления не начисляет рейтинг повторно"
  );

  assert(
    (await archive.getAllCompletedGames()).filter(
      item => item.id === gameId
    ).length === 1,
    "В архиве после повторной финализации остаётся одна партия"
  );

  console.log("\\nREAD PASS: прерванная финализация восстановлена безопасно.");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
