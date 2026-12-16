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
  const originalDirectory = process.cwd();
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-statistics-"));

  try {
    process.chdir(directory);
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

    const repeated = await statistics.recordHeadToHeadResult(
      "white-player", "black-player", "atomic-game-1", "blitz", "white"
    );
    const [whiteRepeated, blackRepeated] = await Promise.all([
      statistics.getStatistics("white-player"),
      statistics.getStatistics("black-player")
    ]);

    assert(repeated.whiteChange === 16 && repeated.blackChange === -16 &&
      whiteRepeated.blitz.played === 1 && blackRepeated.blitz.played === 1,
      "Повторная финализация не начисляет рейтинг и статистику повторно");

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
    process.chdir(originalDirectory);
    await rm(directory, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
