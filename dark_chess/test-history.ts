
import {
  createGame,
  makeMove,
  getGameHistory
} from "./server/src/engine/game";

const game = createGame();

function check(condition: boolean, message: string) {
  if (!condition) {
    console.log("FAIL:", message);
    process.exitCode = 1;
    return;
  }

  console.log("PASS:", message);
}

check(game.history.length === 1, "Начальная позиция записана");

makeMove(game, { row: 6, col: 4 }, { row: 4, col: 4 });

check(game.history.length === 2, "Первый ход записан");
check(game.history[1].move?.color === "white", "Цвет первого хода сохранён");

makeMove(game, { row: 1, col: 4 }, { row: 3, col: 4 });

check(game.history.length === 3, "Второй ход записан");
check(game.history[2].move?.color === "black", "Цвет второго хода сохранён");

check(
  game.history[1].board[4][4]?.color === "white",
  "Первая позиция сохранилась"
);

check(
  game.history[2].board[3][4]?.color === "black",
  "Вторая позиция сохранилась"
);

const history = getGameHistory(game);

history[0].board[7][4] = null;

check(
  game.history[0].board[7][4]?.type === "king",
  "Полученная копия истории не меняет оригинал"
);

console.log("Проверка истории завершена.");
