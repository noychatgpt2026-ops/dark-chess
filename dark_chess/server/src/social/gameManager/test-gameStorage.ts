import {
  initializeGameManager,
  createManagedGame,
  getAllManagedGames,
  getManagedGame
} from "./gameManager";

import {
  loadActiveGames
} from "./gameStorage";

async function runTests(): Promise<void> {
  await initializeGameManager();

  const game1 = await createManagedGame(
    "storage-player-1",
    "storage-player-2",
    "Ной",
    "Игрок2",
    "blitz",
    5
  );

  const game2 = await createManagedGame(
    "storage-player-3",
    "storage-player-4",
    "Игрок3",
    "Игрок4",
    "correspondence",
    3
  );

  console.log("PASS: Две партии созданы");

  const savedGames = await loadActiveGames();

  if (!savedGames.some(game => game.id === game1.id)) {
    throw new Error("FAIL: Первая партия не сохранена");
  }

  console.log("PASS: Первая партия сохранена");

  if (!savedGames.some(game => game.id === game2.id)) {
    throw new Error("FAIL: Вторая партия не сохранена");
  }

  console.log("PASS: Вторая партия сохранена");

  const expectedIds = savedGames.map(game => game.id);

  await initializeGameManager();

  const restoredGames = getAllManagedGames();

  for (const id of expectedIds) {
    if (!getManagedGame(id)) {
      throw new Error(`FAIL: Партия ${id} не восстановлена`);
    }
  }

  console.log("PASS: Партии восстановлены из файла");

  if (restoredGames.length !== savedGames.length) {
    throw new Error("FAIL: Количество восстановленных партий изменилось");
  }

  console.log("PASS: Количество партий совпадает");

  console.log("\nВсе тесты завершены.");
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});