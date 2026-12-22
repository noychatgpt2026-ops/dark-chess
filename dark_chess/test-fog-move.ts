import { Board } from "./server/src/engine/board";
import { createPlayerView } from "./server/src/engine/visibility";

const board: Board = Array.from(
  { length: 8 },
  () => Array(8).fill(null)
);

// Белая ладья и чёрный конь.
board[4][0] = {
  type: "rook",
  color: "white"
};

board[4][6] = {
  type: "knight",
  color: "black"
};

// Видимость до хода.
const before = createPlayerView(board, "white");

// Перемещаем ладью с (4,0) на (6,0).
const movedBoard = board.map(row => [...row]);

movedBoard[6][0] = movedBoard[4][0];
movedBoard[4][0] = null;

// Видимость после хода.
const after = createPlayerView(movedBoard, "white");

console.log("До перемещения:");
console.log("Конь виден:", before.visible[4][6]);
console.log("Старая клетка ладьи видна:", before.visible[4][0]);

console.log("\nПосле перемещения:");
console.log("Конь виден:", after.visible[4][6]);
console.log("Старая клетка ладьи видна:", after.visible[4][0]);
console.log("Новая клетка ладьи видна:", after.visible[6][0]);

if (
  before.visible[4][6] === true &&
  after.visible[4][6] === false &&
  after.visible[6][0] === true
) {
  console.log("\nPASS: видимость правильно обновилась после хода.");
} else {
  console.log("\nFAIL: проверка не пройдена.");
  process.exitCode = 1;
}