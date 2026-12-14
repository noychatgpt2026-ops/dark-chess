
import { createGame, makeMove, getGameView } from "./server/src/engine/game";
import { Color } from "./server/src/engine/board";

const game = createGame();

makeMove(game, { row: 6, col: 4 }, { row: 4, col: 4 });
makeMove(game, { row: 1, col: 4 }, { row: 3, col: 4 });

for (const color of ["white", "black"] as Color[]) {
  console.log("\nПроверка истории для:", color);

  for (const entry of game.history) {
    const historicalGame = {
  board: entry.board,
  currentTurn: entry.currentTurn,
  winner: entry.winner,
  castlingRights: entry.castlingRights,
  history: []
};

    const view = getGameView(historicalGame, color);

    let leaks = 0;

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        if (!view.visible[row][col] && view.board[row][col] !== null) {
          leaks++;
        }
      }
    }

    console.log(
      "Позиция:", entry.ply,
      "| Утечки:", leaks
    );

    if (leaks !== 0) {
      console.log("FAIL: обнаружена утечка!");
      process.exitCode = 1;
    }
  }
}

console.log("\nПроверка завершена.");
