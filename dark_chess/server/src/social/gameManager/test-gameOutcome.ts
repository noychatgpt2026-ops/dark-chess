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
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-outcome-"));
  process.env.DARK_CHESS_DATA_DIR = testDirectory;

  try {
    const {
      initializeGameManager,
      createManagedGame,
      getManagedGame,
      finishManagedGame,
      setManagedGameDrawOffer,
      getManagedGameClock,
      hasEachPlayerMadeAtLeastMoves,
      MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION,
      removeManagedGame
    } = await import("./gameManager");
    const { makeMove } = await import("../../engine/game");

    await initializeGameManager();

    const suffix = randomUUID();
    const drawGame = await createManagedGame(
      `${suffix}-draw-white`,
      `${suffix}-draw-black`,
      "Белые",
      "Чёрные",
      "blitz",
      5
    );

    await setManagedGameDrawOffer(drawGame.id, "white");
    assert(
      getManagedGame(drawGame.id)?.drawOfferBy === "white",
      "Предложение ничьей сохраняется"
    );

    await finishManagedGame(drawGame.id, null, "draw_agreed");
    const completedDraw = getManagedGame(drawGame.id);

    assert(
      completedDraw !== null && completedDraw.completedAt !== null,
      "Ничья помечается завершённой"
    );
    assert(
      completedDraw?.state.winner === null,
      "У ничьей нет победителя"
    );
    assert(
      completedDraw?.completionReason === "draw_agreed",
      "Причина завершения ничьей сохраняется"
    );
    assert(
      completedDraw?.drawOfferBy === null,
      "Предложение очищается после завершения"
    );
    assert(
      getManagedGameClock(drawGame.id)?.isRunning === false,
      "Часы останавливаются после ничьей"
    );

    const earlyResignGame = await createManagedGame(
      `${suffix}-early-white`,
      `${suffix}-early-black`,
      "Белые",
      "Чёрные",
      "blitz",
      5
    );
    assert(
      makeMove(earlyResignGame.state, { row: 6, col: 4 }, { row: 4, col: 4 }),
      "Первый ход ранней партии выполнен"
    );
    assert(
      makeMove(earlyResignGame.state, { row: 1, col: 4 }, { row: 3, col: 4 }),
      "Второй ход ранней партии выполнен"
    );
    assert(
      !hasEachPlayerMadeAtLeastMoves(
        earlyResignGame,
        MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION
      ),
      "После одного хода каждого игрока сдача ещё не сохраняет результат"
    );
    assert(
      await removeManagedGame(earlyResignGame.id) &&
        getManagedGame(earlyResignGame.id) === null,
      "Партия, сданная до двух ходов каждым игроком, полностью удаляется"
    );

    const resignGame = await createManagedGame(
      `${suffix}-resign-white`,
      `${suffix}-resign-black`,
      "Белые",
      "Чёрные",
      "blitz",
      5
    );
    const resignationMoves = [
      [{ row: 6, col: 4 }, { row: 4, col: 4 }],
      [{ row: 1, col: 4 }, { row: 3, col: 4 }],
      [{ row: 7, col: 6 }, { row: 5, col: 5 }],
      [{ row: 0, col: 1 }, { row: 2, col: 2 }]
    ] as const;
    for (const [from, to] of resignationMoves) {
      assert(makeMove(resignGame.state, from, to), "Ход партии перед сдачей выполнен");
    }
    assert(
      hasEachPlayerMadeAtLeastMoves(
        resignGame,
        MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION
      ),
      "После двух ходов каждого игрока результат можно сохранить"
    );

    await finishManagedGame(resignGame.id, "black", "resignation");
    const completedResign = getManagedGame(resignGame.id);

    assert(
      completedResign?.state.winner === "black",
      "При сдаче победителем становится соперник"
    );
    assert(
      completedResign?.completionReason === "resignation",
      "Причина сдачи сохраняется"
    );
    await setManagedGameDrawOffer(resignGame.id, "white");
    await finishManagedGame(resignGame.id, "black", "resignation");
    assert(
      getManagedGame(resignGame.id)?.drawOfferBy === null,
      "Предложение ничьей очищается при сдаче"
    );

    const captureGame = await createManagedGame(
      `${suffix}-capture-white`,
      `${suffix}-capture-black`,
      "Белые",
      "Чёрные",
      "blitz",
      5
    );
    captureGame.state.board = Array.from({ length: 8 }, () => Array(8).fill(null));
    captureGame.state.board[1][0] = { type: "rook", color: "white" };
    captureGame.state.board[0][0] = { type: "king", color: "black" };
    captureGame.state.currentTurn = "white";
    assert(
      makeMove(captureGame.state, { row: 1, col: 0 }, { row: 0, col: 0 }),
      "Белая ладья захватывает чёрного короля в тестовой позиции"
    );
    await setManagedGameDrawOffer(captureGame.id, "black");
    await completeManagedGame(captureGame.id, "king_captured");
    assert(
      getManagedGame(captureGame.id)?.drawOfferBy === null,
      "Предложение ничьей очищается при захвате короля"
    );

    const timeoutGame = await createManagedGame(
      `${suffix}-timeout-white`,
      `${suffix}-timeout-black`,
      "Белые",
      "Чёрные",
      "blitz",
      5
    );
    await setManagedGameDrawOffer(timeoutGame.id, "white");
    await finishManagedGame(timeoutGame.id, "black", "timeout");
    assert(
      getManagedGame(timeoutGame.id)?.drawOfferBy === null,
      "Предложение ничьей очищается при окончании времени"
    );

    console.log("\\nВсе тесты исходов партии завершены.");
  } finally {
    await rm(testDirectory, { recursive: true, force: true });
    delete process.env.DARK_CHESS_DATA_DIR;
  }
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
