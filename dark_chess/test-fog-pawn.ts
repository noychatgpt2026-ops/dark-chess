import { Board } from "./server/src/engine/board";
import { createPlayerView } from "./server/src/engine/visibility";

const board: Board = Array.from(
  { length: 8 },
  () => Array(8).fill(null)
);

// Белая пешка.
board[4][3] = {
  type: "pawn",
  color: "white"
};

// Рассчитываем видимость до хода.
const before = createPlayerView(board, "white");

// Перемещаем пешку на одну клетку вперёд.
const movedBoard = board.map(row => [...row]);

movedBoard[3][3] = movedBoard[4][3];
movedBoard[4][3] = null;

// Рассчитываем видимость после хода.
const after = createPlayerView(movedBoard, "white");

console.log("До перемещения:");
console.log("Клетка пешки (4,3):", before.visible[4][3]);
console.log("Клетка перед пешкой (3,3):", before.visible[3][3]);

console.log("\nПосле перемещения:");
console.log("Старая клетка (4,3):", after.visible[4][3]);
console.log("Новая клетка (3,3):", after.visible[3][3]);
console.log("Клетка перед пешкой (2,3):", after.visible[2][3]);

if (
  before.visible[4][3] === true &&
  after.visible[4][3] === false &&
  after.visible[3][3] === true &&
  after.visible[2][3] === true
) {
  console.log("\nPASS: зона видимости пешки обновилась.");
} else {
  console.log("\nFAIL: проверка не пройдена.");
  process.exitCode = 1;
}