import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }
  console.log(`PASS: ${message}`);
}

async function runTests(): Promise<void> {
  const originalDataDirectory = process.env.DARK_CHESS_DATA_DIR;
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-rematch-"));

  try {
    process.env.DARK_CHESS_DATA_DIR = join(testDirectory, "data");
    const {
      ensureRematchOffer,
      getPendingRematchOffers,
      dismissRematchOffer
    } = await import("./rematchOffers");

    const offer = await ensureRematchOffer(
      "completed-game-1",
      "loser-user",
      "winner-user",
      "Победитель",
      "blitz",
      5
    );

    assert(offer.status === "pending", "Новое предложение реванша ожидает ответа");

    const duplicate = await ensureRematchOffer(
      "completed-game-1",
      "loser-user",
      "winner-user",
      "Победитель",
      "blitz",
      5
    );

    assert(duplicate.id === offer.id, "Повторная финализация не создаёт второе предложение");
    assert(
      (await getPendingRematchOffers("loser-user")).length === 1,
      "Проигравший получает своё ожидающее предложение"
    );
    assert(
      (await getPendingRematchOffers("other-user")).length === 0,
      "Другие пользователи не получают чужое предложение"
    );
    assert(
      !(await dismissRematchOffer(offer.id, "other-user")),
      "Посторонний пользователь не может закрыть предложение"
    );
    assert(
      await dismissRematchOffer(offer.id, "loser-user"),
      "Проигравший может закрыть предложение"
    );
    assert(
      (await getPendingRematchOffers("loser-user")).length === 0,
      "Закрытое предложение больше не доставляется"
    );

    const afterDismiss = await ensureRematchOffer(
      "completed-game-1",
      "loser-user",
      "winner-user",
      "Победитель",
      "blitz",
      5
    );
    assert(
      afterDismiss.id === offer.id && afterDismiss.status === "dismissed",
      "Закрытое предложение не появляется повторно после повторной финализации"
    );

    console.log("\\nВсе тесты предложений реванша завершены.");
  } finally {
    if (originalDataDirectory === undefined) {
      delete process.env.DARK_CHESS_DATA_DIR;
    } else {
      process.env.DARK_CHESS_DATA_DIR = originalDataDirectory;
    }
    await rm(testDirectory, { recursive: true, force: true });
  }
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
