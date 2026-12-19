
import { Board } from "./server/src/engine/board";
import { createGame, makeMove } from "./server/src/engine/game";

function emptyBoard(): Board {
  return Array.from(
    { length: 8 },
    () => Array(8).fill(null)
  );
}

function test(name: string, passed: boolean) {
  console.log(
    passed ? `PASS: ${name}` : `FAIL: ${name}`
  );
  if (!passed) process.exitCode = 1;
}

// 1. После хода белых очередь переходит чёрным.
{
  const game = createGame();

  const success = makeMove(
    game,
    { row: 6, col: 4 },
    { row: 4, col: 4 }
  );

  test(
    "После хода белых очередь переходит чёрным",
    success && game.currentTurn === "black"
  );
}

// 2. Нельзя ходить вне своей очереди.
{
  const game = createGame();

  const success = makeMove(
    game,
    { row: 1, col: 4 },
    { row: 3, col: 4 }
  );

  test(
    "Нельзя сделать ход вне своей очереди",
    !success && game.currentTurn === "white"
  );
}

// 3. Нельзя ходить чужой фигурой.
{
  const game = createGame();

  const success = makeMove(
    game,
    { row: 1, col: 0 },
    { row: 2, col: 0 }
  );

  test("Нельзя ходить чужой фигурой", !success);
}

// 4. Нельзя выйти за пределы доски.
{
  const game = createGame();

  const success = makeMove(
    game,
    { row: 6, col: 4 },
    { row: 8, col: 4 }
  );

  test("Нельзя выйти за пределы доски", !success);
}

// 5. Нельзя захватить собственную фигуру.
{
  const game = createGame();

  game.board = emptyBoard();
  game.board[4][0] = { type: "rook", color: "white" };
  game.board[4][3] = { type: "pawn", color: "white" };

  const success = makeMove(
    game,
    { row: 4, col: 0 },
    { row: 4, col: 3 }
  );

  test("Нельзя захватить собственную фигуру", !success);
}

// 6. Захват короля приносит победу.
{
  const game = createGame();

  game.board = emptyBoard();
  game.board[4][0] = { type: "rook", color: "white" };
  game.board[4][3] = { type: "king", color: "black" };

  const success = makeMove(
    game,
    { row: 4, col: 0 },
    { row: 4, col: 3 }
  );

  test(
    "Захват короля приносит победу белым",
    success &&
    game.winner === "white" &&
    game.board[4][3]?.type === "rook"
  );
}

// 7. После захвата короля партия не продолжается.
{
  const game = createGame();

  game.board = emptyBoard();
  game.board[4][0] = { type: "rook", color: "white" };
  game.board[4][3] = { type: "king", color: "black" };
  game.board[7][7] = { type: "knight", color: "white" };

  makeMove(
    game,
    { row: 4, col: 0 },
    { row: 4, col: 3 }
  );

  const nextMove = makeMove(
    game,
    { row: 7, col: 7 },
    { row: 5, col: 6 }
  );

  test(
    "После окончания партии новые ходы запрещены",
    !nextMove && game.winner === "white"
  );
}

// 8. Захват белого короля приносит победу чёрным.
{
  const game = createGame();

  game.board = emptyBoard();
  game.board[4][0] = { type: "king", color: "white" };
  game.board[4][3] = { type: "rook", color: "black" };
  game.currentTurn = "black";

  const success = makeMove(
    game,
    { row: 4, col: 3 },
    { row: 4, col: 0 }
  );

  test(
    "Захват белого короля приносит победу чёрным",
    success && game.winner === "black"
  );
}

console.log("\nПроверка логики партии завершена.");
