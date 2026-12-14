
import { createBoard } from "./board";

const board = createBoard();

const symbols: Record<string, string> = {
  king: "K",
  queen: "Q",
  rook: "R",
  bishop: "B",
  knight: "N",
  pawn: "P"
};

for (const row of board) {
  console.log(
    row.map(piece => {
      if (!piece) return ".";
      const symbol = symbols[piece.type];
      return piece.color === "white"
        ? symbol
        : symbol.toLowerCase();
    }).join(" ")
  );
}
