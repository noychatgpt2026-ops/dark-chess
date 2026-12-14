import { createGame, getGameView } from "./game";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const game = createGame();
const activeView = getGameView(game, "white");

assert(
  activeView.visible.some(row => row.some(cell => !cell)),
  "Во время активной партии туман войны сохраняется"
);

const drawView = getGameView(game, "white", true);
assert(
  drawView.visible.every(row => row.every(Boolean)),
  "После ничьей все клетки видимы"
);

game.winner = "white";
const resignView = getGameView(game, "black", true);
assert(
  resignView.visible.every(row => row.every(Boolean)),
  "После победы все клетки видимы"
);

console.log("\\nТесты раскрытия доски после завершения пройдены.");
