import { WebSocket } from "ws";
import { Color } from "../../engine/board";

interface GameConnections {
  white: WebSocket | null;
  black: WebSocket | null;
}

const connections = new Map<string, GameConnections>();

export function registerGameConnections(
  gameId: string
): void {
  if (!connections.has(gameId)) {
    connections.set(gameId, {
      white: null,
      black: null
    });
  }
}

export function connectPlayerToGame(
  gameId: string,
  color: Color,
  socket: WebSocket
): void {
  registerGameConnections(gameId);

  const game = connections.get(gameId)!;
  game[color] = socket;
}

export function getGameConnection(
  gameId: string,
  color: Color
): WebSocket | null {
  return connections.get(gameId)?.[color] ?? null;
}

export function disconnectPlayerFromGame(
  gameId: string,
  socket: WebSocket
): void {
  const game = connections.get(gameId);

  if (!game) return;

  if (game.white === socket) {
    game.white = null;
  }

  if (game.black === socket) {
    game.black = null;
  }

  if (!game.white && !game.black) {
    connections.delete(gameId);
  }
}

export function removeGameConnections(
  gameId: string
): void {
  connections.delete(gameId);
}