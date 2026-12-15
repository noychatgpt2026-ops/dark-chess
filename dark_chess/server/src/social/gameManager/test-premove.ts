import { createGame, canMakeMove, makeMove } from "../../engine/game";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const game = createGame();
const plannedFrom = { row: 1, col: 4 };
const plannedTo = { row: 3, col: 4 };

// Чёрные планируют e7-e5, пока очередь белых.
assert(
  canMakeMove(game, plannedFrom, plannedTo),
  "Заранее запланированный ход проверяется на копии позиции"
);
assert(
  game.currentTurn === "white" && game.board[1][4]?.color === "black",
  "Проверка плана не меняет исходную доску и очередь"
);

// Белые делают e2-e4; теперь план чёрных проверяется уже на новой позиции.
assert(
  makeMove(game, { row: 6, col: 4 }, { row: 4, col: 4 }),
  "Ход соперника выполняется перед проверкой плана"
);
assert(
  canMakeMove(game, plannedFrom, plannedTo),
  "План остаётся допустимым после хода соперника"
);
assert(
  makeMove(game, plannedFrom, plannedTo),
  "Допустимый план может быть исполнен автоматически"
);
assert(
  game.currentTurn === "white" && game.board[3][4]?.color === "black",
  "После исполнения плана позиция и очередь обновлены"
);

// После изменения позиции план, ведущий на занятую своей фигурой клетку,
// должен быть отклонён.
const blocked = createGame();
assert(
  makeMove(blocked, { row: 6, col: 4 }, { row: 4, col: 4 }),
  "Подготовка позиции для проверки отмены плана"
);
assert(
  makeMove(blocked, { row: 1, col: 3 }, { row: 3, col: 3 }),
  "Второй подготовительный ход"
);
assert(
  makeMove(blocked, { row: 4, col: 4 }, { row: 3, col: 4 }),
  "Белые занимают клетку, на которую планировала пойти чёрная пешка"
);
assert(
  !canMakeMove(blocked, { row: 1, col: 4 }, { row: 3, col: 4 }),
  "Ставший недопустимым план отклоняется после изменения позиции"
);

console.log("\nВсе тесты проверки ходов заранее пройдены.");
