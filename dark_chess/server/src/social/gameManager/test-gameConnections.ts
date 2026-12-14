import { WebSocket } from "ws";

import {
  registerGameConnections,
  connectPlayerToGame,
  getGameConnection,
  disconnectPlayerFromGame,
  removeGameConnections
} from "./gameConnections";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }

  console.log(`PASS: ${message}`);
}

// Создаём тестовые соединения.
const whiteSocket = {} as WebSocket;
const blackSocket = {} as WebSocket;
const otherSocket = {} as WebSocket;

registerGameConnections("game-1");
registerGameConnections("game-2");

connectPlayerToGame("game-1", "white", whiteSocket);
connectPlayerToGame("game-1", "black", blackSocket);

connectPlayerToGame("game-2", "white", otherSocket);

assert(
  getGameConnection("game-1", "white") === whiteSocket,
  "Соединение белого игрока сохранено"
);

assert(
  getGameConnection("game-1", "black") === blackSocket,
  "Соединение чёрного игрока сохранено"
);

assert(
  getGameConnection("game-2", "white") === otherSocket,
  "Вторая партия имеет отдельное соединение"
);

disconnectPlayerFromGame("game-1", whiteSocket);

assert(
  getGameConnection("game-1", "white") === null,
  "Отключение белого игрока обработано"
);

assert(
  getGameConnection("game-1", "black") === blackSocket,
  "Соединение соперника осталось активным"
);

removeGameConnections("game-2");

assert(
  getGameConnection("game-2", "white") === null,
  "Соединения удалённой партии очищены"
);

console.log("\nВсе тесты завершены.");