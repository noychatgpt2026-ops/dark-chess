
import { Board, Color } from "./server/src/engine/board";
import { getVisibleSquares } from "./server/src/engine/visibility";

function emptyBoard(): Board {
  return Array.from(
    { length: 8 },
    () => Array(8).fill(null)
  );
}

function check(
  name: string,
  board: Board,
  expected: [number, number][]
) {
  const visible = getVisibleSquares(board, "white");

  const missing = expected.filter(
    ([row, col]) => !visible.has(`${row},${col}`)
  );

  if (missing.length === 0) {
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}. Не видны:`, missing);
    process.exitCode = 1;
  }
}

// 1. Ладья: видит по горизонтали и вертикали.
{
  const board = emptyBoard();
  board[4][3] = { type: "rook", color: "white" };

  check("Ладья — прямые направления", board, [
    [4, 0], [4, 7], [0, 3], [7, 3]
  ]);
}

// 2. Слон: видит по диагоналям.
{
  const board = emptyBoard();
  board[4][3] = { type: "bishop", color: "white" };

  check("Слон — диагонали", board, [
    [0, 7], [7, 0], [1, 0], [7, 6]
  ]);
}

// 3. Ферзь: сочетает обзор ладьи и слона.
{
  const board = emptyBoard();
  board[4][3] = { type: "queen", color: "white" };

  check("Ферзь — прямые и диагонали", board, [
    [4, 0], [4, 7], [0, 3], [7, 3],
    [0, 7], [7, 0], [1, 0], [7, 6]
  ]);
}

// 4. Конь: видит клетки по форме буквы Г.
{
  const board = emptyBoard();
  board[4][3] = { type: "knight", color: "white" };

  check("Конь — восемь направлений", board, [
    [2, 2], [2, 4], [3, 1], [3, 5],
    [5, 1], [5, 5], [6, 2], [6, 4]
  ]);
}

// 5. Король: видит соседние клетки.
{
  const board = emptyBoard();
  board[4][3] = { type: "king", color: "white" };

  check("Король — соседние клетки", board, [
    [3, 2], [3, 3], [3, 4],
    [4, 2],         [4, 4],
    [5, 2], [5, 3], [5, 4]
  ]);
}

// 6. Пешка: видит вперёд и по диагоналям.
{
  const board = emptyBoard();
  board[4][3] = { type: "pawn", color: "white" };

  check("Пешка — вперёд и диагонали", board, [
    [3, 3], [3, 2], [3, 4]
  ]);
}

// 7. Препятствие: ладья не видит клетки за ним.
{
  const board = emptyBoard();

  board[4][0] = { type: "rook", color: "white" };
  board[4][3] = { type: "pawn", color: "white" };

  const visible = getVisibleSquares(board, "white");

  const passed =
    visible.has("4,3") &&
    !visible.has("4,4") &&
    !visible.has("4,5");

  console.log(
    passed
      ? "PASS: Ладья останавливает обзор на препятствии"
      : "FAIL: Ошибка обзора за препятствием"
  );
  if (!passed) process.exitCode = 1;
}

console.log("\nПроверка завершена.");
