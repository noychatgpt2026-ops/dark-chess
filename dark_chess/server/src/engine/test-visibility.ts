
import { Board, Piece } from "./board";
import { createPlayerView } from "./visibility";

// Создаём тестовую доску.
const board: Board = Array.from(
  { length: 8 },
  () => Array(8).fill(null)
);

// Белая ладья и чёрный конь.
const whiteRook: Piece = {
  type: "rook",
  color: "white"
};

const blackKnight: Piece = {
  type: "knight",
  color: "black"
};

board[4][0] = whiteRook;
board[4][3] = blackKnight;

function showWhiteView(title: string) {
  console.log("\n" + title);

  const view = createPlayerView(board, "white");

  for (let row = 0; row < 8; row++) {
    const line = view.board[row].map((piece, col) => {
      if (!view.visible[row][col]) return "?";
      if (!piece) return ".";

      const symbols: Record<string, string> = {
        king: "K",
        queen: "Q",
        rook: "R",
        bishop: "B",
        knight: "N",
        pawn: "P"
      };

      const symbol = symbols[piece.type];

      return piece.color === "white"
        ? symbol
        : symbol.toLowerCase();
    });

    console.log(line.join(" "));
  }
}

// 1. Конь находится на линии видимости ладьи.
showWhiteView("КОНЬ ВИДЕН");

// 2. Конь перемещается на другую клетку.
// Имитируем ход коня (4,3) -> (2,4).
board[4][3] = null;
board[2][4] = blackKnight;

showWhiteView("КОНЬ ПОКИНУЛ ЗОНУ ВИДИМОСТИ");

// 3. Конь возвращается на прежнюю клетку.
board[2][4] = null;
board[4][3] = blackKnight;

showWhiteView("КОНЬ СНОВА ВИДЕН");
