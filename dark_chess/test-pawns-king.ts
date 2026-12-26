
import { Board } from "./server/src/engine/board";
import { Position, getPossibleMoves } from "./server/src/engine/moves";
import { createGame, makeMove } from "./server/src/engine/game";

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

function test(name: string, passed: boolean) {
  console.log(passed ? `PASS: ${name}` : `FAIL: ${name}`);
  if (!passed) process.exitCode = 1;
}

// 1. Пешка ходит на одну клетку вперёд.
{
  const board = emptyBoard();
  board[6][3] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 6, col: 3 });

  test("Пешка ходит на одну клетку", hasMove(moves, 5, 3));
}

// 2. Пешка с начальной позиции ходит на две клетки.
{
  const board = emptyBoard();
  board[6][3] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 6, col: 3 });

  test("Пешка ходит на две клетки с начальной позиции", hasMove(moves, 4, 3));
}

// 3. Пешка не перепрыгивает через фигуру.
{
  const board = emptyBoard();
  board[6][3] = { type: "pawn", color: "white" };
  board[5][3] = { type: "knight", color: "black" };

  const moves = getPossibleMoves(board, { row: 6, col: 3 });

  test(
    "Пешка не проходит через препятствие",
    !hasMove(moves, 5, 3) && !hasMove(moves, 4, 3)
  );
}

// 4. Пешка захватывает противника по диагонали.
{
  const board = emptyBoard();
  board[6][3] = { type: "pawn", color: "white" };
  board[5][4] = { type: "pawn", color: "black" };

  const moves = getPossibleMoves(board, { row: 6, col: 3 });

  test("Пешка захватывает по диагонали", hasMove(moves, 5, 4));
}

// 5. Пешка не может захватить фигуру прямо.
{
  const board = emptyBoard();
  board[6][3] = { type: "pawn", color: "white" };
  board[5][3] = { type: "pawn", color: "black" };

  const moves = getPossibleMoves(board, { row: 6, col: 3 });

  test("Пешка не захватывает прямо", !hasMove(moves, 5, 3));
}

// 6. Король перемещается на соседнюю клетку.
{
  const board = emptyBoard();
  board[4][4] = { type: "king", color: "white" };

  const moves = getPossibleMoves(board, { row: 4, col: 4 });

  test(
    "Король перемещается на соседние клетки",
    hasMove(moves, 3, 4) &&
    hasMove(moves, 4, 3) &&
    hasMove(moves, 5, 5)
  );
}

// 7. Король может захватить чужую фигуру.
{
  const board = emptyBoard();
  board[4][4] = { type: "king", color: "white" };
  board[3][4] = { type: "rook", color: "black" };

  const moves = getPossibleMoves(board, { row: 4, col: 4 });

  test("Король захватывает фигуру противника", hasMove(moves, 3, 4));
}

// 8. Король не может занять клетку своей фигуры.
{
  const board = emptyBoard();
  board[4][4] = { type: "king", color: "white" };
  board[3][4] = { type: "pawn", color: "white" };

  const moves = getPossibleMoves(board, { row: 4, col: 4 });

  test("Король не захватывает свою фигуру", !hasMove(moves, 3, 4));
}

// 9. Король может войти под атаку ладьи.
// В наших шахматах нет шаха и обязательного ухода от атаки.
{
  const game = createGame();

  game.board = emptyBoard();
  game.board[7][4] = { type: "king", color: "white" };
  game.board[0][4] = { type: "rook", color: "black" };

  const success = makeMove(
    game,
    { row: 7, col: 4 },
    { row: 6, col: 4 }
  );

  test(
    "Король может переместиться под атаку",
    success &&
    game.board[6][4]?.type === "king"
  );
}

console.log("\nПроверка пешек и короля завершена.");
