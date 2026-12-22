
import { Board, Color } from "./server/src/engine/board";
import { Position, getPossibleMoves } from "./server/src/engine/moves";

function emptyBoard(): Board {
  return Array.from(
    { length: 8 },
    () => Array(8).fill(null)
  );
}

function hasMove(
  moves: Position[],
  row: number,
  col: number
): boolean {
  return moves.some(
    move => move.row === row && move.col === col
  );
}

function test(
  name: string,
  passed: boolean
) {
  console.log(
    passed ? `PASS: ${name}` : `FAIL: ${name}`
  );
  if (!passed) process.exitCode = 1;
}

// 1. Ладья не проходит через свою фигуру.
{
  const board = emptyBoard();

  board[4][0] = { type: "rook", color: "white" };
  board[4][3] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 4, col: 0 });

  test(
    "Ладья не проходит через свою фигуру",
    !hasMove(moves, 4, 3) && !hasMove(moves, 4, 4)
  );
}

// 2. Ладья может захватить чужую фигуру,
// но не проходит дальше неё.
{
  const board = emptyBoard();

  board[4][0] = { type: "rook", color: "white" };
  board[4][3] = { type: "pawn", color: "black" };

  const moves = getPossibleMoves(board, { row: 4, col: 0 });

  test(
    "Ладья захватывает чужую фигуру и останавливается",
    hasMove(moves, 4, 3) && !hasMove(moves, 4, 4)
  );
}

// 3. Слон не проходит через препятствие.
{
  const board = emptyBoard();

  board[6][1] = { type: "bishop", color: "white" };
  board[4][3] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 6, col: 1 });

  test(
    "Слон не проходит через свою фигуру",
    !hasMove(moves, 4, 3) && !hasMove(moves, 3, 4)
  );
}

// 4. Слон может захватить чужую фигуру,
// но не проходит дальше.
{
  const board = emptyBoard();

  board[6][1] = { type: "bishop", color: "white" };
  board[4][3] = { type: "pawn", color: "black" };

  const moves = getPossibleMoves(board, { row: 6, col: 1 });

  test(
    "Слон захватывает чужую фигуру и останавливается",
    hasMove(moves, 4, 3) && !hasMove(moves, 3, 4)
  );
}

// 5. Ферзь не проходит через препятствие.
{
  const board = emptyBoard();

  board[6][1] = { type: "queen", color: "white" };
  board[4][3] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 6, col: 1 });

  test(
    "Ферзь не проходит через свою фигуру",
    !hasMove(moves, 4, 3) && !hasMove(moves, 3, 4)
  );
}

// 6. Конь перепрыгивает через препятствие.
{
  const board = emptyBoard();

  board[4][3] = { type: "knight", color: "white" };
  board[4][4] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 4, col: 3 });

  test(
    "Конь перепрыгивает через другие фигуры",
    hasMove(moves, 2, 2) && hasMove(moves, 2, 4)
  );
}

// 7. Конь не может встать на свою фигуру.
{
  const board = emptyBoard();

  board[4][3] = { type: "knight", color: "white" };
  board[2][2] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 4, col: 3 });

  test(
    "Конь не захватывает свою фигуру",
    !hasMove(moves, 2, 2)
  );
}

console.log("\nПроверка перемещения завершена.");
