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
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-statistics-"));

  try {
    process.env.DARK_CHESS_DATA_DIR = join(directory, "data");
    const statistics = await import("./statistics");

    const first = await statistics.recordHeadToHeadResult(
      "white-player", "black-player", "atomic-game-1", "blitz", "white"
    );

    assert(first.whiteChange === 16 && first.blackChange === -16,
      "Рейтинг обоих игроков рассчитывается от одной исходной пары рейтингов");

    const [whiteAfter, blackAfter] = await Promise.all([
      statistics.getStatistics("white-player"),
      statistics.getStatistics("black-player")
    ]);

    assert(whiteAfter.blitz.rating === 1216 && blackAfter.blitz.rating === 1184,
      "Оба рейтинга сохраняются после одной атомарной операции");
    assert(whiteAfter.blitz.played === 1 && blackAfter.blitz.played === 1,
      "Статистика обеих сторон обновляется вместе");

    const repeatedResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        statistics.recordHeadToHeadResult(
          "white-player", "black-player", "atomic-game-1", "blitz", "white"
        )
      )
    );
    const [whiteRepeated, blackRepeated] = await Promise.all([
      statistics.getStatistics("white-player"),
      statistics.getStatistics("black-player")
    ]);

    assert(repeatedResults.every(result =>
      result.whiteChange === 16 && result.blackChange === -16
    ) && whiteRepeated.blitz.played === 1 && blackRepeated.blitz.played === 1,
      "Пять одновременных повторных финализаций не начисляют рейтинг и статистику повторно");

    const unevenDraw = await statistics.recordHeadToHeadResult(
      "white-player", "black-player", "atomic-game-uneven-draw", "blitz", null
    );
    const [unevenWhite, unevenBlack] = await Promise.all([
      statistics.getStatistics("white-player"),
      statistics.getStatistics("black-player")
    ]);
    assert(unevenDraw.whiteChange === -1 && unevenDraw.blackChange === 1 &&
      unevenWhite.blitz.draws === 1 && unevenBlack.blitz.draws === 1 &&
      unevenWhite.blitz.rating === 1215 && unevenBlack.blitz.rating === 1185,
      "Ничья при разных рейтингах корректно компенсирует разницу Эло");

    const draw = await statistics.recordHeadToHeadResult(
      "draw-white", "draw-black", "atomic-game-draw", "correspondence", null
    );
    const [drawWhite, drawBlack] = await Promise.all([
      statistics.getStatistics("draw-white"),
      statistics.getStatistics("draw-black")
    ]);
    assert(draw.whiteChange === 0 && draw.blackChange === 0 &&
      drawWhite.correspondence.draws === 1 &&
      drawBlack.correspondence.draws === 1,
      "Ничья записывается обоим игрокам без изменения рейтинга");

    const blackWin = await statistics.recordHeadToHeadResult(
      "white-loser", "black-winner", "atomic-game-black-win", "correspondence", "black"
    );
    const [blackWinnerStats, whiteLoserStats] = await Promise.all([
      statistics.getStatistics("black-winner"),
      statistics.getStatistics("white-loser")
    ]);
    assert(blackWin.whiteChange === -16 && blackWin.blackChange === 16 &&
      blackWinnerStats.correspondence.wins === 1 &&
      whiteLoserStats.correspondence.losses === 1,
      "Победа чёрных корректно меняет рейтинг и статистику обоих игроков");
    assert(blackWinnerStats.blitz.rating === 1200 &&
      blackWinnerStats.blitz.played === 0,
      "Результат заочной партии не затрагивает рейтинг блица");

    assert(await rejects(() => statistics.recordHeadToHeadResult(
      "invalid-white", "invalid-black", "atomic-game-invalid-mode",
      "rapid" as any, "white"
    )), "Недопустимый режим не принимается при записи рейтинга");
    assert(await rejects(() => statistics.recordHeadToHeadResult(
      "invalid-white", "invalid-black", "atomic-game-invalid-winner",
      "blitz", "unknown" as any
    )), "Недопустимый победитель не принимается при записи рейтинга");

    const concurrentGameIds = ["atomic-game-concurrent-1", "atomic-game-concurrent-2"];
    await Promise.all(concurrentGameIds.map(gameId =>
      statistics.recordHeadToHeadResult(
        "concurrent-white", "concurrent-black", gameId, "blitz", "white"
      )
    ));
    const [concurrentWhite, concurrentBlack] = await Promise.all([
      statistics.getStatistics("concurrent-white"),
      statistics.getStatistics("concurrent-black")
    ]);
    assert(concurrentWhite.blitz.played === 2 &&
      concurrentBlack.blitz.played === 2 &&
      concurrentWhite.ratingHistory.length === 2 &&
      concurrentBlack.ratingHistory.length === 2,
      "Параллельное завершение разных партий сохраняет обе записи рейтинга");

    await statistics.recordGameResult(
      "partial-white", "atomic-game-partial", "blitz", "win", 16
    );

    assert(await rejects(() => statistics.recordHeadToHeadResult(
      "partial-white", "partial-black", "atomic-game-partial", "blitz", "white"
    )), "Частичная старая запись блокируется вместо потенциально неверного пересчёта");

    const partialBlack = await statistics.getStatistics("partial-black");
    assert(partialBlack.blitz.played === 0 && partialBlack.blitz.rating === 1200,
      "При обнаружении частичной записи рейтинг второго игрока не меняется");

    console.log("\\nВсе тесты атомарной записи рейтинга пройдены.");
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
