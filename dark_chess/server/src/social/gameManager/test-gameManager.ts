import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
  console.log(`PASS: ${message}`);
}

async function runTests(): Promise<void> {
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-manager-"));
  process.env.DARK_CHESS_DATA_DIR = testDirectory;

  try {
    const {
      initializeGameManager,
      createManagedGame,
      getManagedGame,
      getPlayerManagedGames,
      getPlayerColor,
      completeManagedGame,
      getAllManagedGames
    } = await import("./gameManager");

    const testId = randomUUID();
    const player1 = `${testId}-player-1`;
    const player2 = `${testId}-player-2`;
    const player3 = `${testId}-player-3`;
    const player4 = `${testId}-player-4`;

    await initializeGameManager();

    const game1 = await createManagedGame(
      player1, player2, "Ной", "Игрок2", "blitz", 5
    );
    const game2 = await createManagedGame(
      player3, player4, "Игрок3", "Игрок4", "correspondence", 3
    );

    assert(game1.id !== game2.id, "У партий разные ID");
    assert(
      getManagedGame(game1.id)?.id === game1.id,
      "Первая партия находится по ID"
    );
    assert(
      getManagedGame(game2.id)?.id === game2.id,
      "Вторая партия находится по ID"
    );
    assert(
      getPlayerManagedGames(player1).length === 1,
      "У первого игрока одна партия"
    );
    assert(
      getPlayerManagedGames(player3).length === 1,
      "У третьего игрока своя партия"
    );
    assert(
      getPlayerColor(game1, player1) === "white",
      "Первый игрок белыми"
    );
    assert(
      getPlayerColor(game1, player2) === "black",
      "Второй игрок чёрными"
    );
    assert(
      getAllManagedGames().length >= 2,
      "Менеджер хранит независимые партии"
    );
    assert(
      await completeManagedGame(game1.id) === null,
      "Незавершённая партия не отмечается завершённой"
    );

    console.log("\\nВсе тесты завершены.");
  } finally {
    await rm(testDirectory, { recursive: true, force: true });
    delete process.env.DARK_CHESS_DATA_DIR;
  }
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
