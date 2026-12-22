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
      "Использование: test-statistics-restart.ts write|read TEST_DIRECTORY"
    );
  }

  process.env.DARK_CHESS_DATA_DIR = join(testDirectory, "data");
  const statistics = await import("./statistics");

  if (mode === "write") {
    const result = await statistics.recordHeadToHeadResult(
      "restart-rating-white",
      "restart-rating-black",
      "restart-rating-game",
      "blitz",
      "white"
    );

    assert(
      result.whiteChange === 16 && result.blackChange === -16,
      "Перед перезапуском рассчитано изменение рейтинга обоих игроков"
    );

    await statistics.recordHeadToHeadResult(
      "restart-rating-white",
      "restart-rating-black",
      "restart-rating-draw",
      "correspondence",
      null
    );

    console.log("\\nWRITE PASS: статистика сохранена.");
    return;
  }

  const [white, black] = await Promise.all([
    statistics.getStatistics("restart-rating-white"),
    statistics.getStatistics("restart-rating-black")
  ]);

  assert(
    white.blitz.rating === 1216 &&
      white.blitz.played === 1 &&
      white.blitz.wins === 1 &&
      white.blitz.losses === 0 &&
      white.blitz.draws === 0,
    "Рейтинг и статистика белых восстановлены после перезапуска"
  );
  assert(
    black.blitz.rating === 1184 &&
      black.blitz.played === 1 &&
      black.blitz.losses === 1 &&
      black.blitz.wins === 0 &&
      black.blitz.draws === 0,
    "Рейтинг и статистика чёрных восстановлены после перезапуска"
  );
  assert(
    white.correspondence.played === 1 &&
      white.correspondence.draws === 1 &&
      black.correspondence.played === 1 &&
      black.correspondence.draws === 1,
    "Ничья и статистика заочного режима сохранены после перезапуска"
  );
  assert(
    white.ratingHistory.length === 2 &&
      black.ratingHistory.length === 2 &&
      white.ratingHistory.some(item => item.gameId === "restart-rating-game") &&
      black.ratingHistory.some(item => item.gameId === "restart-rating-draw"),
    "История рейтинга обоих игроков восстановлена полностью"
  );

  console.log("\\nREAD PASS: статистика и рейтинг восстановлены.");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
