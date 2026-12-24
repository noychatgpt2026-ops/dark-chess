import assert from "node:assert/strict";
import { WebSocket } from "ws";

import {
  connectPlayerToGame,
  disconnectPlayerFromGame,
  getGameConnection,
  getGameConnections,
  hasGameConnection,
  removeGameConnections
} from "./gameConnections";

function fakeSocket(): WebSocket {
  return { readyState: WebSocket.OPEN } as WebSocket;
}

const gameId = "multi-device-test";
const whiteDesktop = fakeSocket();
const whitePhone = fakeSocket();
const blackDesktop = fakeSocket();

try {
  connectPlayerToGame(gameId, "white", whiteDesktop);
  connectPlayerToGame(gameId, "white", whitePhone);
  connectPlayerToGame(gameId, "black", blackDesktop);

  assert.equal(getGameConnections(gameId, "white").length, 2);
  assert.equal(getGameConnection(gameId, "white"), whiteDesktop);
  assert.equal(hasGameConnection(gameId, "white", whitePhone), true);
  assert.equal(getGameConnections(gameId, "black").length, 1);

  disconnectPlayerFromGame(gameId, whitePhone);
  assert.equal(getGameConnections(gameId, "white").length, 1);
  assert.equal(hasGameConnection(gameId, "white", whiteDesktop), true);
  assert.equal(hasGameConnection(gameId, "white", whitePhone), false);

  disconnectPlayerFromGame(gameId, whiteDesktop);
  assert.equal(getGameConnections(gameId, "white").length, 0);
  assert.equal(getGameConnections(gameId, "black").length, 1);

  removeGameConnections(gameId);
  assert.equal(getGameConnections(gameId, "black").length, 0);

  console.log("PASS: multiple device connections per game player");
} finally {
  removeGameConnections(gameId);
}
