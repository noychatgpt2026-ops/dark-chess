import { createGame, makeMove } from "./server/src/engine/game";
import type { Color } from "./server/src/engine/board";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean): void {
  if (condition) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    failed++;
    console.log(`FAIL: ${name}`);
  }
}

type Promotion = "queen" | "rook" | "bishop" | "knight";

function prepareGame(color: Color, pawnRow: number) {
  const game = createGame();

  for (const row of game.board) {
    row.fill(null);
  }

  game.board[7][4] = { type: "king", color: "white" };
  game.board[0][4] = { type: "king", color: "black" };

  const pawnColor: Color = color;
  const fromRow = pawnRow;
  const toRow = color === "white" ? 0 : 7;

  game.board[fromRow][0] = { type: "pawn", color: pawnColor };
  game.currentTurn = color;

  return { game, from: { row: fromRow, col: 0 }, to: { row: toRow, col: 0 } };
}

const promotionTypes: Promotion[] = ["queen", "rook", "bishop", "knight"];

for (const color of ["white", "black"] as Color[]) {
  const pawnRow = color === "white" ? 1 : 6;

  for (const promotion of promotionTypes) {
    const { game, from, to } = prepareGame(color, pawnRow);
    const result = makeMove(game, from, to, promotion);
    const promoted = game.board[to.row][to.col];

    check(
      `${color}: превращение пешки в ${promotion}`,
      result === true &&
        promoted?.type === promotion &&
        promoted.color === color &&
        game.board[from.row][from.col] === null
    );

    check(
      `${color}: превращение ${promotion} записано в историю`,
      game.history.length === 2 &&
        game.history[1].board[to.row][to.col]?.type === promotion &&
        game.history[1].board[to.row][to.col]?.color === color
    );
  }
}

// Нельзя завершить ход на последней горизонтали без выбора фигуры.
{
  const { game, from, to } = prepareGame("white", 1);
  const result = makeMove(game, from, to);
  check(
    "Без выбора фигуры превращение отклоняется",
    result === false &&
      game.board[from.row][from.col]?.type === "pawn" &&
      game.board[to.row][to.col] === null &&
      game.history.length === 1 &&
      game.currentTurn === "white"
  );
}

// Недопустимый тип фигуры должен быть отклонён.
{
  const { game, from, to } = prepareGame("white", 1);
  const result = makeMove(game, from, to, "king" as Promotion);
  check(
    "Превращение в короля запрещено",
    result === false &&
      game.board[from.row][from.col]?.type === "pawn" &&
      game.board[to.row][to.col] === null
  );
}

// Нельзя передавать превращение при обычном ходе пешки.
{
  const { game } = prepareGame("white", 3);
  const result = makeMove(
    game,
    { row: 3, col: 0 },
    { row: 2, col: 0 },
    "queen"
  );
  check(
    "Выбор превращения при обычном ходе отклоняется",
    result === false &&
      game.board[3][0]?.type === "pawn" &&
      game.board[2][0] === null &&
      game.history.length === 1
  );
}

console.log(`\nИтого: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  throw new Error("Есть ошибки в тестах превращения пешки");
}
