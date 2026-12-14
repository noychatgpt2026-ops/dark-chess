import { randomUUID } from "node:crypto";

import {
  initializeGameManager,
  createManagedGame,
  getManagedGame,
  finishManagedGame,
  setManagedGameDrawOffer,
  getManagedGameClock
} from "./gameManager";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
  console.log(`PASS: ${message}`);
}

async function runTests(): Promise<void> {
  await initializeGameManager();

  const suffix = randomUUID();
  const drawGame = await createManagedGame(
    `${suffix}-draw-white`,
    `${suffix}-draw-black`,
    "Белые",
    "Чёрные",
    "blitz",
    5
  );

  await setManagedGameDrawOffer(drawGame.id, "white");
  assert(
    getManagedGame(drawGame.id)?.drawOfferBy === "white",
    "Предложение ничьей сохраняется"
  );

  await finishManagedGame(drawGame.id, null, "draw_agreed");
  const completedDraw = getManagedGame(drawGame.id);

  assert(
    completedDraw !== null && completedDraw.completedAt !== null,
    "Ничья помечается завершённой"
  );
  assert(
    completedDraw?.state.winner === null,
    "У ничьей нет победителя"
  );
  assert(
    completedDraw?.completionReason === "draw_agreed",
    "Причина завершения ничьей сохраняется"
  );
  assert(
    completedDraw?.drawOfferBy === null,
    "Предложение очищается после завершения"
  );
  assert(
    getManagedGameClock(drawGame.id)?.isRunning === false,
    "Часы останавливаются после ничьей"
  );

  const resignGame = await createManagedGame(
    `${suffix}-resign-white`,
    `${suffix}-resign-black`,
    "Белые",
    "Чёрные",
    "blitz",
    5
  );

  await finishManagedGame(resignGame.id, "black", "resignation");
  const completedResign = getManagedGame(resignGame.id);

  assert(
    completedResign?.state.winner === "black",
    "При сдаче победителем становится соперник"
  );
  assert(
    completedResign?.completionReason === "resignation",
    "Причина сдачи сохраняется"
  );

  console.log("\nВсе тесты исходов партии завершены.");
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
