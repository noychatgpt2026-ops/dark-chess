
import { createGame, makeMove } from "./game";

const game = createGame();

function move(
  fromRow: number,
  fromCol: number,
  toRow: number,
  toCol: number
) {
  const result = makeMove(
    game,
    { row: fromRow, col: fromCol },
    { row: toRow, col: toCol }
  );

  console.log(
    result ? "Ход выполнен" : "Ход отклонён",
    "| Следующий игрок:", game.currentTurn,
    "| Победитель:", game.winner
  );
}

// 1. Белая пешка e2-e4
move(6, 4, 4, 4);

// 2. Чёрная пешка d7-d5
move(1, 3, 3, 3);

// 3. Белая пешка e4xd5
move(4, 4, 3, 3);

// Проверяем доску
console.log("\nСостояние доски:");

for (const row of game.board) {
  console.log(
    row.map(piece => {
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
    }).join(" ")
  );
}
