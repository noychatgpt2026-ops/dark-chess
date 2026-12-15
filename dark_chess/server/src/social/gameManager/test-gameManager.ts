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
      getAllManagedGames,
      activateManagedGame
    } = await import("./gameManager");
    const { makeMove } = await import("../../engine/game");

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
      Date.parse(game1.draftExpiresAt!) - Date.parse(game1.createdAt) === 5 * 60_000,
      "Черновик блиц-партии получает собственный пятиминутный TTL"
    );
    assert(
      Date.parse(game2.draftExpiresAt!) - Date.parse(game2.createdAt) === 3 * 86_400_000,
      "Черновик заочной партии получает TTL из выбранного времени на ход"
    );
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

    const activationMoves = [
      [{ row: 6, col: 4 }, { row: 4, col: 4 }],
      [{ row: 1, col: 4 }, { row: 3, col: 4 }],
      [{ row: 7, col: 6 }, { row: 5, col: 5 }],
      [{ row: 0, col: 1 }, { row: 2, col: 2 }]
    ] as const;

    for (let i = 0; i < 3; i++) {
      const [from, to] = activationMoves[i];
      assert(makeMove(game1.state, from, to), `Подготовительный ход черновика ${i + 1}`);
    }

    const stillDraft = await activateManagedGame(game1.id);
    assert(
      stillDraft?.isActive === false && stillDraft.startedAt === null,
      "После трёх ходов партия остаётся черновиком"
    );

    const [fourthFrom, fourthTo] = activationMoves[3];
    assert(makeMove(game1.state, fourthFrom, fourthTo), "Четвёртый ход черновика выполнен");

    const activated = await activateManagedGame(game1.id);
    assert(
      activated?.isActive === true && activated.startedAt !== null,
      "После двух ходов каждого игрока черновик активируется"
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
