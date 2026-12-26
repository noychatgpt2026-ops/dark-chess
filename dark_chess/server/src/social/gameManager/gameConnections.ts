import { WebSocket } from "ws";
import { Color } from "../../engine/board";

interface GameConnections {
  white: Set<WebSocket>;
  black: Set<WebSocket>;
}

const connections = new Map<string, GameConnections>();

export function registerGameConnections(gameId: string): void {
  if (!connections.has(gameId)) {
    connections.set(gameId, {
      white: new Set<WebSocket>(),
      black: new Set<WebSocket>()
    });
  }
}

export function connectPlayerToGame(
  gameId: string,
  color: Color,
  socket: WebSocket
): void {
  registerGameConnections(gameId);
  connections.get(gameId)![color].add(socket);
}

export function getGameConnections(
  gameId: string,
  color: Color
): WebSocket[] {
  const sockets = connections.get(gameId)?.[color];
  if (!sockets) return [];

  // Remove sockets that have already closed, including sockets whose close
  // event has not yet been processed.
  for (const socket of sockets) {
    if (socket.readyState !== WebSocket.OPEN) sockets.delete(socket);
  }

  return Array.from(sockets);
}

export function getGameConnection(
  gameId: string,
  color: Color
): WebSocket | null {
  return getGameConnections(gameId, color)[0] ?? null;
}

export function hasGameConnection(
  gameId: string,
  color: Color,
  socket: WebSocket
): boolean {
  return getGameConnections(gameId, color).includes(socket);
}

export function disconnectPlayerFromGame(
  gameId: string,
  socket: WebSocket
): void {
  const game = connections.get(gameId);
  if (!game) return;

  game.white.delete(socket);
  game.black.delete(socket);

  if (game.white.size === 0 && game.black.size === 0) {
    connections.delete(gameId);
  }
}

export function removeGameConnections(gameId: string): void {
  connections.delete(gameId);
}
