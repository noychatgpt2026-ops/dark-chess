import {
  Board,
  Color,
  Piece,
  PieceType,
  createBoard
} from "./board";
import { Position, getPossibleMoves } from "./moves";
import { createPlayerView, PlayerView } from "./visibility";

export interface MoveRecord {
  color: Color;
  from: Position;
  to: Position;
  capturedPiece: Piece | null;
}

export interface CastlingRights {
  whiteKingSide: boolean;
  whiteQueenSide: boolean;
  blackKingSide: boolean;
  blackQueenSide: boolean;
}

export interface HistoryEntry {
  ply: number;
  move: MoveRecord | null;
  board: Board;
  currentTurn: Color;
  winner: Color | null;
  castlingRights: CastlingRights;
}

export interface GameState {
  board: Board;
  currentTurn: Color;
  winner: Color | null;
  castlingRights: CastlingRights;
  history: HistoryEntry[];
}

export type PromotionPiece = "queen" | "rook" | "bishop" | "knight";

function copyBoard(board: Board): Board {
  return board.map(row =>
    row.map(piece => piece ? { ...piece } : null)
  );
}

function copyCastlingRights(rights: CastlingRights): CastlingRights {
  return { ...rights };
}

function createHistoryEntry(
  game: GameState,
  move: MoveRecord | null
): HistoryEntry {
  return {
    ply: game.history.length,
    move: move
      ? {
          ...move,
          from: { ...move.from },
          to: { ...move.to },
          capturedPiece: move.capturedPiece
            ? { ...move.capturedPiece }
            : null
        }
      : null,
    board: copyBoard(game.board),
    currentTurn: game.currentTurn,
    winner: game.winner,
    castlingRights: copyCastlingRights(game.castlingRights)
  };
}

export function createGame(): GameState {
  const game: GameState = {
    board: createBoard(),
    currentTurn: "white",
    winner: null,
    castlingRights: {
      whiteKingSide: true,
      whiteQueenSide: true,
      blackKingSide: true,
      blackQueenSide: true
    },
    history: []
  };

  game.history.push(createHistoryEntry(game, null));
  return game;
}

function isPromotionPiece(value: unknown): value is PromotionPiece {
  return value === "queen" ||
    value === "rook" ||
    value === "bishop" ||
    value === "knight";
}

function canCastle(
  game: GameState,
  from: Position,
  to: Position,
  color: Color
): boolean {
  const homeRow = color === "white" ? 7 : 0;
  if (from.row !== homeRow || from.col !== 4 || to.row !== homeRow) {
    return false;
  }

  const king = game.board[homeRow][4];
  if (!king || king.type !== "king" || king.color !== color) {
    return false;
  }

  const kingSide = to.col === 6;
  const queenSide = to.col === 2;
  if (!kingSide && !queenSide) return false;

  const rights = game.castlingRights;
  const rightAvailable = color === "white"
    ? (kingSide ? rights.whiteKingSide : rights.whiteQueenSide)
    : (kingSide ? rights.blackKingSide : rights.blackQueenSide);

  if (!rightAvailable) return false;

  const rookCol = kingSide ? 7 : 0;
  const rook = game.board[homeRow][rookCol];
  if (!rook || rook.type !== "rook" || rook.color !== color) {
    return false;
  }

  const emptyCols = kingSide ? [5, 6] : [1, 2, 3];
  return emptyCols.every(col => game.board[homeRow][col] === null);
}

function revokeCastlingRights(
  game: GameState,
  piece: Piece,
  from: Position,
  capturedPiece: Piece | null,
  to: Position
): void {
  if (piece.type === "king") {
    if (piece.color === "white") {
      game.castlingRights.whiteKingSide = false;
      game.castlingRights.whiteQueenSide = false;
    } else {
      game.castlingRights.blackKingSide = false;
      game.castlingRights.blackQueenSide = false;
    }
  }

  if (piece.type === "rook") {
    if (piece.color === "white" && from.row === 7) {
      if (from.col === 7) game.castlingRights.whiteKingSide = false;
      if (from.col === 0) game.castlingRights.whiteQueenSide = false;
    }
    if (piece.color === "black" && from.row === 0) {
      if (from.col === 7) game.castlingRights.blackKingSide = false;
      if (from.col === 0) game.castlingRights.blackQueenSide = false;
    }
  }

  if (capturedPiece?.type === "rook") {
    if (capturedPiece.color === "white" && to.row === 7) {
      if (to.col === 7) game.castlingRights.whiteKingSide = false;
      if (to.col === 0) game.castlingRights.whiteQueenSide = false;
    }
    if (capturedPiece.color === "black" && to.row === 0) {
      if (to.col === 7) game.castlingRights.blackKingSide = false;
      if (to.col === 0) game.castlingRights.blackQueenSide = false;
    }
  }
}

export function makeMove(
  game: GameState,
  from: Position,
  to: Position,
  promotion?: PromotionPiece
): boolean {
  if (game.winner) return false;

  if (
    !Number.isInteger(from.row) ||
    !Number.isInteger(from.col) ||
    !Number.isInteger(to.row) ||
    !Number.isInteger(to.col) ||
    from.row < 0 || from.row > 7 ||
    from.col < 0 || from.col > 7 ||
    to.row < 0 || to.row > 7 ||
    to.col < 0 || to.col > 7
  ) {
    return false;
  }

  const piece = game.board[from.row]?.[from.col];
  if (!piece || piece.color !== game.currentTurn) return false;

  const target = game.board[to.row][to.col];
  if (target?.color === piece.color) return false;

  const isCastle = piece.type === "king" &&
    Math.abs(to.col - from.col) === 2 &&
    canCastle(game, from, to, piece.color);

  const ordinaryMoveAllowed = getPossibleMoves(game.board, from).some(
    move => move.row === to.row && move.col === to.col
  );

  if (!ordinaryMoveAllowed && !isCastle) return false;

  const reachesPromotionRank = piece.type === "pawn" &&
    ((piece.color === "white" && to.row === 0) ||
     (piece.color === "black" && to.row === 7));

  if (reachesPromotionRank) {
    if (!isPromotionPiece(promotion)) return false;
  } else if (promotion !== undefined) {
    return false;
  }

  const moveRecord: MoveRecord = {
    color: game.currentTurn,
    from: { ...from },
    to: { ...to },
    capturedPiece: target ? { ...target } : null
  };

  revokeCastlingRights(game, piece, from, target, to);

  // Захват короля завершает партию; шаха и мата в этих шахматах нет.
  if (target?.type === "king") {
    game.winner = game.currentTurn;
  }

  game.board[from.row][from.col] = null;

  if (isCastle) {
    const row = from.row;
    if (to.col === 6) {
      game.board[row][5] = game.board[row][7];
      game.board[row][7] = null;
    } else {
      game.board[row][3] = game.board[row][0];
      game.board[row][0] = null;
    }
  }

  game.board[to.row][to.col] = reachesPromotionRank
    ? { type: promotion as PieceType, color: piece.color }
    : piece;

  if (!game.winner) {
    game.currentTurn =
      game.currentTurn === "white" ? "black" : "white";
  }

  game.history.push(createHistoryEntry(game, moveRecord));
  return true;
}

/**
 * Проверяет допустимость хода на копии позиции, не меняя состояние партии.
 * Используется сервером для проверки отложенных ходов.
 */
export function canMakeMove(
  game: GameState,
  from: Position,
  to: Position,
  promotion?: PromotionPiece
): boolean {
  const piece = game.board[from.row]?.[from.col];
  if (!piece) return false;

  const simulatedGame: GameState = {
    board: copyBoard(game.board),
    // При планировании очередь ещё принадлежит сопернику.
    // Проверяем ход так, как если бы очередь уже перешла к владельцу фигуры.
    currentTurn: piece.color,
    winner: game.winner,
    castlingRights: copyCastlingRights(game.castlingRights),
    // Проверочный ход не должен добавлять запись в историю настоящей партии.
    history: [...game.history]
  };
  return makeMove(simulatedGame, from, to, promotion);
}

export function getGameView(
  game: GameState,
  color: Color,
  revealAll = false
): PlayerView {
  // После завершения партии туман войны исчезает.
  // При ничьей winner равен null, поэтому завершённость передаётся отдельно.
  if (revealAll || game.winner !== null) {
    return {
      visible: Array.from(
        { length: 8 },
        () => Array.from({ length: 8 }, () => true)
      ),
      board: copyBoard(game.board)
    };
  }

  // Во время обычной партии сохраняется прежняя видимость.
  return createPlayerView(game.board, color);
}

export function getGameHistory(
  game: GameState
): HistoryEntry[] {
  return game.history.map(entry => ({
    ply: entry.ply,
    move: entry.move
      ? {
          ...entry.move,
          from: { ...entry.move.from },
          to: { ...entry.move.to },
          capturedPiece: entry.move.capturedPiece
            ? { ...entry.move.capturedPiece }
            : null
        }
      : null,
    board: copyBoard(entry.board),
    currentTurn: entry.currentTurn,
    winner: entry.winner,
    castlingRights: copyCastlingRights(entry.castlingRights)
  }));
}
