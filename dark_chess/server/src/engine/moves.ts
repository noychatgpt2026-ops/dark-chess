
import { Board, Color, Piece } from "./board";

export interface Position {
  row: number;
  col: number;
}

export function getPossibleMoves(
  board: Board,
  from: Position
): Position[] {
  const piece = board[from.row]?.[from.col];

  if (!piece) return [];

  const moves: Position[] = [];

  const add = (row: number, col: number): boolean => {
    if (row < 0 || row > 7 || col < 0 || col > 7) {
      return false;
    }

    const target = board[row][col];

    if (target && target.color === piece.color) {
      return false;
    }

    moves.push({ row, col });

    return !target;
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
    ],
    king: [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [-1, 1], [1, -1], [1, 1]
    ],
    knight: [
      [-2, -1], [-2, 1], [-1, -2], [-1, 2],
      [1, -2], [1, 2], [2, -1], [2, 1]
    ]
  };

  if (piece.type === "pawn") {
    const direction = piece.color === "white" ? -1 : 1;
    const startRow = piece.color === "white" ? 6 : 1;

    const nextRow = from.row + direction;

    if (
      nextRow >= 0 &&
      nextRow <= 7 &&
      !board[nextRow][from.col]
    ) {
      moves.push({ row: nextRow, col: from.col });

      const doubleRow = from.row + direction * 2;

      if (
        from.row === startRow &&
        !board[doubleRow][from.col]
      ) {
        moves.push({ row: doubleRow, col: from.col });
      }
    }

    for (const offset of [-1, 1]) {
      const col = from.col + offset;

      if (col < 0 || col > 7 || nextRow < 0 || nextRow > 7) {
        continue;
      }

      const target = board[nextRow][col];

      if (target && target.color !== piece.color) {
        moves.push({ row: nextRow, col });
      }
    }

    return moves;
  }

  const vectors = directions[piece.type];

  for (const [dr, dc] of vectors) {
    let row = from.row + dr;
    let col = from.col + dc;

    while (row >= 0 && row <= 7 && col >= 0 && col <= 7) {
      const canContinue = add(row, col);

      if (!canContinue || piece.type === "knight" || piece.type === "king") {
        break;
      }

      row += dr;
      col += dc;
    }
  }

  return moves;
}
