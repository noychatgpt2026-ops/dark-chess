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

async function rejects(operation: () => Promise<unknown>): Promise<boolean> {
  try {
    await operation();
    return false;
  } catch {
    return true;
  }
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
      activateManagedGame,
      hasEachPlayerMadeAtLeastMoves,
      MIN_MOVES_PER_PLAYER_TO_START_CLOCKS,
      MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION,
      getManagedGameClock,
      setManagedGameDrawOffer,
      finishManagedGame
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
    assert(
      await rejects(() => createManagedGame(
        player1, player2, "Ной", "Игрок2", "blitz", 1
      )),
      "Менеджер отклоняет недопустимую длительность блица"
    );
    assert(
      await rejects(() => createManagedGame(
        player1, player2, "Ной", "Игрок2", "correspondence", 2
      )),
      "Менеджер отклоняет недопустимую длительность заочной партии"
    );
    assert(
      await rejects(() => createManagedGame(
        player1, player2, "Ной", "Игрок2", "rapid" as any, 10
      )),
      "Менеджер отклоняет неизвестный режим партии"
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

    const activationMoves = [
      [{ row: 6, col: 4 }, { row: 4, col: 4 }],
      [{ row: 1, col: 4 }, { row: 3, col: 4 }],
      [{ row: 7, col: 6 }, { row: 5, col: 5 }],
      [{ row: 0, col: 1 }, { row: 2, col: 2 }]
    ] as const;

    const [firstFrom, firstTo] = activationMoves[0];
    assert(makeMove(game1.state, firstFrom, firstTo), "Первый ход белых выполнен");
    const beforeBothMoved = await activateManagedGame(game1.id);
    assert(
      beforeBothMoved?.isActive === false && beforeBothMoved.startedAt === null,
      "После хода только одного игрока игровые часы ещё не запущены"
    );

    const [secondFrom, secondTo] = activationMoves[1];
    assert(makeMove(game1.state, secondFrom, secondTo), "Первый ход чёрных выполнен");
    const activated = await activateManagedGame(game1.id);
    assert(
      activated?.isActive === true && activated.startedAt !== null &&
        getManagedGameClock(game1.id)?.isRunning === true,
      "Игровые часы запускаются сразу после первого хода каждого игрока"
    );
    assert(
      !hasEachPlayerMadeAtLeastMoves(game1, MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION),
      "После одного хода каждого игрока сдача ещё не должна сохраняться в истории"
    );

    const [thirdFrom, thirdTo] = activationMoves[2];
    assert(makeMove(game1.state, thirdFrom, thirdTo), "Второй ход белых выполнен");
    const [fourthFrom, fourthTo] = activationMoves[3];
    assert(makeMove(game1.state, fourthFrom, fourthTo), "Второй ход чёрных выполнен");
    assert(
      hasEachPlayerMadeAtLeastMoves(game1, MIN_MOVES_PER_PLAYER_TO_SAVE_ON_RESIGNATION),
      "После двух ходов каждого игрока партия достигает порога сохранения результата"
    );
    assert(
      hasEachPlayerMadeAtLeastMoves(game1, MIN_MOVES_PER_PLAYER_TO_START_CLOCKS),
      "Общий помощник подтверждает порог запуска часов"
    );
    assert(
      await completeManagedGame(game1.id) === null,
      "Незавершённая партия не отмечается завершённой"
    );

    // Проверка хранения и снятия предложения ничьей.
    const offeredDraw = await setManagedGameDrawOffer(game1.id, "white");
    assert(
      offeredDraw?.drawOfferBy === "white",
      "Предложение ничьей сохраняется от имени белых"
    );
    const withdrawnDraw = await setManagedGameDrawOffer(game1.id, null);
    assert(
      withdrawnDraw?.drawOfferBy === null,
      "Предложение ничьей можно отозвать"
    );
    const blackOffer = await setManagedGameDrawOffer(game1.id, "black");
    assert(
      blackOffer?.drawOfferBy === "black",
      "Соперник может создать собственное предложение после отзыва предыдущего"
    );
    const declinedDraw = await setManagedGameDrawOffer(game1.id, null);
    assert(
      declinedDraw?.drawOfferBy === null,
      "Отклонённое предложение удаляется из состояния партии"
    );

    const drawCompleted = await finishManagedGame(
      game1.id,
      null,
      "draw_agreed"
    );
    assert(
      drawCompleted?.completedAt !== null &&
        drawCompleted?.completionReason === "draw_agreed" &&
        drawCompleted?.state.winner === null,
      "Согласованная ничья завершает партию без победителя"
    );
    assert(
      drawCompleted?.turnStartedAt === null &&
        drawCompleted?.drawOfferBy === null,
      "После ничьей часы остановлены, предложение очищено"
    );
    assert(
      getManagedGame(game1.id)?.completedAt === drawCompleted?.completedAt &&
        getAllManagedGames().some(game => game.id === game1.id),
      "Завершённая партия остаётся доступной менеджеру для восстановления финализации"
    );
    assert(
      await setManagedGameDrawOffer(game1.id, "white") === null,
      "Нельзя создать предложение ничьей в завершённой партии"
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
