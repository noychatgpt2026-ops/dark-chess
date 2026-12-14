
export type Color = "white" | "black";

export type PieceType =
  | "king"
  | "queen"
  | "rook"
  | "bishop"
  | "knight"
  | "pawn";

export interface Piece {
  type: PieceType;
  color: Color;
}

export type Square = Piece | null;

export type Board = Square[][];

export function createBoard(): Board {
  const board: Board = Array.from(
    { length: 8 },
    () => Array(8).fill(null)
  );

  const backRow: PieceType[] = [
    "rook",
    "knight",
    "bishop",
    "queen",
    "king",
    "bishop",
    "knight",
    "rook"
  ];

  for (let col = 0; col < 8; col++) {
    board[0][col] = {
      type: backRow[col],
      color: "black"
    };

    board[1][col] = {
      type: "pawn",
      color: "black"
    };

    board[6][col] = {
      type: "pawn",
      color: "white"
    };

    board[7][col] = {
      type: backRow[col],
      color: "white"
    };
  }

  return board;
}
