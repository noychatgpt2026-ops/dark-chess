import { createGame, makeMove } from "./server/src/engine/game";

function prepareGame(
  whiteKing: [number, number],
  whiteRook: [number, number],
  blackKing: [number, number]
) {
  const game = createGame();

  for (const row of game.board) {
    row.fill(null);
  }

  game.board[whiteKing[0]][whiteKing[1]] = {
    type: "king",
    color: "white"
  };
  game.board[whiteRook[0]][whiteRook[1]] = {
    type: "rook",
    color: "white"
  };
  game.board[blackKing[0]][blackKing[1]] = {
    type: "king",
    color: "black"
  };

  return game;
}

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean) {
  if (condition) {
    console.log("PASS:", name);
    passed++;
  } else {
    console.log("FAIL:", name);
    failed++;
  }
}

// Короткая рокировка белых: король e1-g1, ладья h1-f1.
{
  const game = prepareGame([7, 4], [7, 7], [0, 0]);
  const moved = makeMove(game, { row: 7, col: 4 }, { row: 7, col: 6 });

  check("Разрешена короткая рокировка белых", moved);
  check("Король оказался на g1", game.board[7][6]?.type === "king");
  check("Ладья оказалась на f1", game.board[7][5]?.type === "rook");
  check("Права белых на рокировку отозваны", 
    !game.castlingRights.whiteKingSide && !game.castlingRights.whiteQueenSide);
  check("Права на рокировку сохранены в истории",
    !game.history[1].castlingRights.whiteKingSide &&
    !game.history[1].castlingRights.whiteQueenSide);
}

// Длинная рокировка белых: король e1-c1, ладья a1-d1.
{
  const game = prepareGame([7, 4], [7, 0], [0, 7]);
  const moved = makeMove(game, { row: 7, col: 4 }, { row: 7, col: 2 });

  check("Разрешена длинная рокировка белых", moved);
  check("Король оказался на c1", game.board[7][2]?.type === "king");
  check("Ладья оказалась на d1", game.board[7][3]?.type === "rook");
}

// Рокировка невозможна, если король ранее ходил, даже если вернулся.
{
  const game = prepareGame([7, 4], [7, 7], [0, 0]);
  const first = makeMove(game, { row: 7, col: 4 }, { row: 6, col: 4 });
  const black = makeMove(game, { row: 0, col: 0 }, { row: 1, col: 0 });
  const back = makeMove(game, { row: 6, col: 4 }, { row: 7, col: 4 });
  const castle = makeMove(game, { row: 7, col: 4 }, { row: 7, col: 6 });

  check("Король может уйти и вернуться", first && black && back);
  check("После хода короля рокировка запрещена", !castle);
}

// Рокировка невозможна, если ладья ранее ходила, даже если вернулась.
{
  const game = prepareGame([7, 4], [7, 7], [0, 0]);
  const rookOut = makeMove(game, { row: 7, col: 7 }, { row: 6, col: 7 });
  const black = makeMove(game, { row: 0, col: 0 }, { row: 1, col: 0 });
  const rookBack = makeMove(game, { row: 6, col: 7 }, { row: 7, col: 7 });
  const castle = makeMove(game, { row: 7, col: 4 }, { row: 7, col: 6 });

  check("Ладья может уйти и вернуться", rookOut && black && rookBack);
  check("После хода ладьи рокировка запрещена", !castle);
}

// Чёрная короткая рокировка.
{
  const game = prepareGame([7, 0], [0, 7], [0, 4]);
  game.board[0][7]!.color = "black";
game.currentTurn = "black";

  const moved = makeMove(game, { row: 0, col: 4 }, { row: 0, col: 6 });

  check("Разрешена короткая рокировка чёрных", moved);
  check("Чёрный король оказался на g8", game.board[0][6]?.type === "king" &&
    game.board[0][6]?.color === "black");
  check("Чёрная ладья оказалась на f8", game.board[0][5]?.type === "rook" &&
    game.board[0][5]?.color === "black");
}

console.log(`\nИтого: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exitCode = 1;
