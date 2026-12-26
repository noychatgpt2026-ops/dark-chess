
import { Board, Color } from "./server/src/engine/board";
import { getVisibleSquares } from "./server/src/engine/visibility";

function emptyBoard(): Board {
  return Array.from(
    { length: 8 },
    () => Array(8).fill(null)
  );
}

function testBlocker(
  pieceType: "rook" | "bishop" | "queen",
  blockerColor: Color,
  name: string,
  from: [number, number],
  blocker: [number, number],
  beyond: [number, number]
) {
  const board = emptyBoard();

  board[from[0]][from[1]] = {
    type: pieceType,
    color: "white"
  };

  board[blocker[0]][blocker[1]] = {
    type: "pawn",
    color: blockerColor
  };

  const visible = getVisibleSquares(board, "white");

  const blockerVisible = visible.has(
    `${blocker[0]},${blocker[1]}`
  );

  const beyondHidden = !visible.has(
    `${beyond[0]},${beyond[1]}`
  );

  if (blockerVisible && beyondHidden) {
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}`);
    process.exitCode = 1;
  }
}

// Ладья: препятствие на горизонтали.
for (const color of ["white", "black"] as Color[]) {
  testBlocker(
    "rook",
    color,
    `Ладья — препятствие ${color}`,
    [4, 0],
    [4, 3],
    [4, 4]
  );
}

// Слон: препятствие на диагонали.
for (const color of ["white", "black"] as Color[]) {
  testBlocker(
    "bishop",
    color,
    `Слон — препятствие ${color}`,
    [6, 1],
    [4, 3],
    [2, 5]
  );
}

// Ферзь: препятствие на диагонали.
for (const color of ["white", "black"] as Color[]) {
  testBlocker(
    "queen",
    color,
    `Ферзь — препятствие ${color}`,
    [6, 1],
    [4, 3],
    [2, 5]
  );
}

console.log("\nПроверка препятствий завершена.");
