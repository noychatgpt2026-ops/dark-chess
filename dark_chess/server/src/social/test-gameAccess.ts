import { isGameParticipant } from "./gameAccess";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const game = {
  whitePlayerId: "white-player",
  blackPlayerId: "black-player"
};

assert(isGameParticipant(game, "white-player"), "Белый участник получает доступ");
assert(isGameParticipant(game, "black-player"), "Чёрный участник получает доступ");
assert(!isGameParticipant(game, "spectator"), "Посторонний зритель не получает доступ");
assert(!isGameParticipant(null, "spectator"), "Несуществующая партия не даёт доступ");

console.log("\nВсе тесты доступа к партии пройдены.");
