
import { createBoard } from "./board";
import { getPossibleMoves } from "./moves";

const board = createBoard();

function showMoves(name: string, row: number, col: number) {
  const moves = getPossibleMoves(board, { row, col });

  console.log(
    name + ":",
    moves.map(m => `${m.row},${m.col}`).join(" | ")
  );
}

// Белая пешка e2
showMoves("Белая пешка e2", 6, 4);

// Белая ладья a1
showMoves("Белая ладья a1", 7, 0);

// Белый конь b1
showMoves("Белый конь b1", 7, 1);

// Белый король e1
showMoves("Белый король e1", 7, 4);
