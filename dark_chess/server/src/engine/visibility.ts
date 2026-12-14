
import { Board, Color, Piece } from "./board";
import { Position } from "./moves";

export interface PlayerView {
  // Какие клетки видит игрок
  visible: boolean[][];

  // Содержимое видимых клеток.
  // Скрытые клетки всегда содержат null.
  board: (Piece | null)[][];
}

const inside = (row: number, col: number): boolean =>
  row >= 0 && row < 8 && col >= 0 && col < 8;

export function getVisibleSquares(
  board: Board,
  color: Color
): Set<string> {
  const visible = new Set<string>();

  const add = (row: number, col: number) => {
    if (inside(row, col)) {
      visible.add(`${row},${col}`);
    }
  };

  const directions: Record<string, number[][]> = {
    rook: [
      [-1, 0], [1, 0], [0, -1], [0, 1]
    ],
    bishop: [
      [-1, -1], [-1, 1], [1, -1], [1, 1]
    ],
    queen: [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [-1, 1], [1, -1], [1, 1]
    ]
  };

  // Все свои фигуры всегда видны.
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const piece = board[row][col];

      if (piece?.color === color) {
        add(row, col);
      }
    }
  }

  // Рассчитываем видимость от каждой своей фигуры.
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const piece = board[row][col];

      if (!piece || piece.color !== color) {
        continue;
      }

      if (piece.type === "pawn") {
        const direction = color === "white" ? -1 : 1;

        // Клетка перед пешкой.
        add(row + direction, col);

        // Диагонали пешки видны, даже если они пустые.
        add(row + direction, col - 1);
        add(row + direction, col + 1);

        // Поле двойного хода, если пешка на начальной позиции
        // и клетка перед ней свободна.
        const startRow = color === "white" ? 6 : 1;

        if (
          row === startRow &&
          inside(row + direction, col) &&
          !board[row + direction][col]
        ) {
          add(row + direction * 2, col);
        }

        continue;
      }

      if (piece.type === "knight") {
        const jumps = [
          [-2, -1], [-2, 1],
          [-1, -2], [-1, 2],
          [1, -2], [1, 2],
          [2, -1], [2, 1]
        ];

        for (const [dr, dc] of jumps) {
          add(row + dr, col + dc);
        }

        continue;
      }

      if (piece.type === "king") {
        const steps = [
          [-1, -1], [-1, 0], [-1, 1],
          [0, -1],           [0, 1],
          [1, -1],  [1, 0],  [1, 1]
        ];

        for (const [dr, dc] of steps) {
          add(row + dr, col + dc);
        }

        continue;
      }

      // Ладья, слон и ферзь видят клетки по направлениям
      // движения до первой занятой клетки включительно.
      const vectors = directions[piece.type];

      if (!vectors) continue;

      for (const [dr, dc] of vectors) {
        let nextRow = row + dr;
        let nextCol = col + dc;

        while (inside(nextRow, nextCol)) {
          add(nextRow, nextCol);

          if (board[nextRow][nextCol] !== null) {
            break;
          }

          nextRow += dr;
          nextCol += dc;
        }
      }
    }
  }

  return visible;
}

export function createPlayerView(
  board: Board,
  color: Color
): PlayerView {
  const visibleSquares = getVisibleSquares(board, color);

  const visible = Array.from(
    { length: 8 },
    (_, row) =>
      Array.from(
        { length: 8 },
        (_, col) => visibleSquares.has(`${row},${col}`)
      )
  );

  const playerBoard = board.map((row, rowIndex) =>
    row.map((piece, colIndex) =>
      visible[rowIndex][colIndex] ? piece : null
    )
  );

  return {
    visible,
    board: playerBoard
  };
}
