
import {
  createGame,
  makeMove,
  getGameHistory
} from "./server/src/engine/game";

const game = createGame();

function check(condition: boolean, message: string) {
  if (!condition) {
    console.log("FAIL:", message);
    process.exitCode = 1;
    return;
  }

  console.log("PASS:", message);
}

check(game.history.length === 1, "Начальная позиция записана");

makeMove(game, { row: 6, col: 4 }, { row: 4, col: 4 });

check(game.history.length === 2, "Первый ход записан");
check(game.history[1].move?.color === "white", "Цвет первого хода сохранён");

makeMove(game, { row: 1, col: 4 }, { row: 3, col: 4 });

check(game.history.length === 3, "Второй ход записан");
check(game.history[2].move?.color === "black", "Цвет второго хода сохранён");

check(
  game.history[1].board[4][4]?.color === "white",
  "Первая позиция сохранилась"
);

check(
  game.history[2].board[3][4]?.color === "black",
  "Вторая позиция сохранилась"
);

const history = getGameHistory(game);

history[0].board[7][4] = null;

check(
  game.history[0].board[7][4]?.type === "king",
  "Полученная копия истории не меняет оригинал"
);


check(
  game.history.every((entry, index) => entry.ply === index),
  "Номера полуходов идут без пропусков и повторов"
);

check(
  game.history[1].board[6][4] === null &&
  game.history[1].board[4][4]?.type === "pawn" &&
  game.history[1].board[4][4]?.color === "white",
  "Снимок первого хода не изменился после следующих ходов"
);

// Проверяем запись взятия и независимость вложенных объектов MoveRecord.
const captureGame = createGame();
makeMove(captureGame, { row: 6, col: 4 }, { row: 4, col: 4 });
makeMove(captureGame, { row: 1, col: 4 }, { row: 3, col: 4 });
makeMove(captureGame, { row: 6, col: 3 }, { row: 4, col: 3 });
makeMove(captureGame, { row: 3, col: 4 }, { row: 4, col: 3 });

const captureEntry = captureGame.history[4];
check(
  captureEntry.move?.color === "black" &&
  captureEntry.move.capturedPiece?.type === "pawn" &&
  captureEntry.move.capturedPiece.color === "white",
  "История правильно сохраняет взятую фигуру"
);

const copiedHistory = getGameHistory(captureGame);
if (copiedHistory[4].move) {
  copiedHistory[4].move.from.row = 0;
  copiedHistory[4].move.to.col = 7;
  if (copiedHistory[4].move.capturedPiece) {
    copiedHistory[4].move.capturedPiece.color = "black";
  }
}
copiedHistory[4].board[4][3] = null;

check(
  captureGame.history[4].move?.from.row === 3 &&
  captureGame.history[4].move?.to.col === 3 &&
  captureGame.history[4].move?.capturedPiece?.color === "white" &&
  captureGame.history[4].board[4][3]?.color === "black",
  "Изменение копии истории и вложенных данных хода не портит оригинал"
);

// Повторяем все записанные ходы в отдельной партии и сравниваем позиции.
const replayGame = createGame();
for (const entry of captureGame.history.slice(1)) {
  const move = entry.move;
  if (!move) {
    throw new Error("В истории после начальной позиции отсутствует запись хода");
  }
  const movingPiece = captureGame.history[entry.ply - 1].board[move.from.row][move.from.col];
  const reachesPromotionRank = movingPiece?.type === "pawn" &&
    ((movingPiece.color === "white" && move.to.row === 0) ||
     (movingPiece.color === "black" && move.to.row === 7));
  const promotion = reachesPromotionRank
    ? captureGame.history[entry.ply].board[move.to.row][move.to.col]?.type
    : undefined;

  const replayed = makeMove(
    replayGame,
    move.from,
    move.to,
    promotion as "queen" | "rook" | "bishop" | "knight" | undefined
  );
  check(replayed, `Повтор хода ${entry.ply} из истории принимается`);

  const replayedEntry = replayGame.history[entry.ply];
  check(
    JSON.stringify(replayedEntry.board) === JSON.stringify(entry.board) &&
    replayedEntry.currentTurn === entry.currentTurn &&
    replayedEntry.winner === entry.winner &&
    JSON.stringify(replayedEntry.castlingRights) === JSON.stringify(entry.castlingRights),
    `Повтор хода ${entry.ply} восстанавливает точную позицию и права рокировки`
  );
}

check(
  replayGame.history.length === captureGame.history.length,
  "Повтор партии создаёт ровно столько же записей истории"
);

console.log("Проверка истории завершена.");
