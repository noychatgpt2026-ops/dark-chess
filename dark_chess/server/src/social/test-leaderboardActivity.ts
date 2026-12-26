import { buildLastMoveAtByUser } from "./leaderboardActivity";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const latest = buildLastMoveAtByUser([
  {
    whitePlayerId: "alice",
    blackPlayerId: "bob",
    lastMoveAtByPlayer: {
      alice: "2026-12-10T10:00:00.000Z",
      bob: "2026-12-10T10:05:00.000Z"
    }
  },
  {
    whitePlayerId: "alice",
    blackPlayerId: "carol",
    lastMoveAtByPlayer: {
      alice: "2026-12-11T10:00:00.000Z",
      carol: "2026-12-11T10:10:00.000Z"
    }
  },
  {
    whitePlayerId: "bob",
    blackPlayerId: "carol",
    lastMoveAtByPlayer: {
      bob: "not-a-date",
      carol: "2026-12-09T10:00:00.000Z",
      unrelated: "2026-12-31T10:00:00.000Z"
    }
  }
]);

assert(
  latest.get("alice") === "2026-12-11T10:00:00.000Z",
  "Для игрока выбирается самое позднее время хода"
);
assert(
  latest.get("bob") === "2026-12-10T10:05:00.000Z",
  "Некорректная дата не заменяет последнее корректное время"
);
assert(
  latest.get("carol") === "2026-12-11T10:10:00.000Z",
  "Учитываются ходы игрока в разных партиях"
);
assert(
  !latest.has("unrelated"),
  "Не учитываются ID, не являющиеся участниками партии"
);
assert(
  buildLastMoveAtByUser([]).size === 0,
  "Пустой список партий даёт пустую карту активности"
);

console.log("\\nВсе тесты агрегации активности игроков пройдены.");
