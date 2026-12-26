import { Board } from "./server/src/engine/board";
import { createPlayerView } from "./server/src/engine/visibility";

// Создаём пустую доску.
function emptyBoard(): Board {
  return Array.from(
    { length: 8 },
    () => Array(8).fill(null)
  );
}

// Исходная позиция.
const blockedBoard = emptyBoard();

blockedBoard[4][0] = {
  type: "rook",
  color: "white"
};

blockedBoard[4][3] = {
  type: "pawn",
  color: "white"
};

blockedBoard[4][6] = {
  type: "knight",
  color: "black"
};

// Белая ладья пока не видит чёрного коня:
// путь закрывает собственная пешка.
const blockedView = createPlayerView(
  blockedBoard,
  "white"
);

// Убираем пешку с линии обзора.
// Чёрный конь остаётся на прежней клетке.
const openBoard = blockedBoard.map(row => [...row]);

openBoard[4][3] = null;

const openView = createPlayerView(
  openBoard,
  "white"
);

console.log("Проверка скрытия и повторного появления фигуры:");

console.log(
  "Конь на прежней клетке (4,6):",
  blockedBoard[4][6]
);

console.log(
  "Когда обзор закрыт:",
  blockedView.board[4][6]
);

console.log(
  "Когда обзор открыт:",
  openView.board[4][6]
);

if (
  blockedView.board[4][6] === null &&
  openView.board[4][6]?.type === "knight"
) {
  console.log("\nPASS: фигура скрывается и снова появляется.");
} else {
  console.log("\nFAIL: проверка не пройдена.");
  process.exitCode = 1;
}