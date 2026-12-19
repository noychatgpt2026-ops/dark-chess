import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function rejects(operation: () => Promise<unknown>): Promise<boolean> {
  try {
    await operation();
    return false;
  } catch {
    return true;
  }
}

async function run(): Promise<void> {
  const originalDataDirectory = process.env.DARK_CHESS_DATA_DIR;
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-requests-"));

  try {
    process.env.DARK_CHESS_DATA_DIR = join(directory, "data");
    const requests = await import("./publicRequests");

    const request = await requests.createPublicRequest(
      "request-owner",
      "correspondence",
      1
    );

    const blitzRequest = await requests.createPublicRequest(
      "blitz-request-owner",
      "blitz",
      5
    );
    assert(
      Date.parse(blitzRequest.expiresAt ?? "") -
        Date.parse(blitzRequest.createdAt) === 5 * 60_000,
      "Блиц-заявка получает TTL, равный выбранному времени всей партии"
    );

    const expiry = Date.parse(request.expiresAt ?? "");
    const created = Date.parse(request.createdAt);
    assert(
      Number.isFinite(expiry) && expiry - created === 86_400_000,
      "Заочная заявка получает отдельный срок жизни в один день"
    );

    assert(
      (await requests.getPublicRequests("request-visitor")).length === 2,
      "Действующие заявки видны другим игрокам"
    );
    assert(
      (await requests.getMyPublicRequests("request-owner")).length === 1,
      "Автор видит собственную действующую заявку"
    );

    const requestSnapshot = await requests.getPublicRequestLists([
      "request-owner",
      "request-visitor"
    ]);
    assert(
      requestSnapshot.get("request-owner")?.requests.length === 1 &&
        requestSnapshot.get("request-owner")?.myRequests.length === 1,
      "Общий снимок разделяет чужие и собственные заявки автора"
    );
    assert(
      requestSnapshot.get("request-visitor")?.requests.length === 2 &&
        requestSnapshot.get("request-visitor")?.myRequests.length === 0,
      "Общий снимок показывает посетителю все чужие заявки"
    );

    const file = join(directory, "data", "publicRequests.json");
    const saved = JSON.parse(await readFile(file, "utf8")) as any[];
    saved[0].expiresAt = new Date(Date.now() - 1).toISOString();
    await writeFile(file, JSON.stringify(saved), "utf8");

    assert(
      (await requests.getPublicRequests("request-visitor")).length === 1 &&
      (await requests.getMyPublicRequests("request-owner")).length === 0,
      "Просроченная заявка исчезает из обоих списков, действующая остаётся"
    );
    assert(
      await rejects(() => requests.joinPublicRequest(
        request.id,
        "request-visitor"
      )),
      "К просроченной заявке нельзя присоединиться"
    );

    const rollbackCandidate = await requests.createPublicRequest(
      "rollback-owner",
      "blitz",
      5
    );

    const concurrentCandidate = await requests.createPublicRequest(
      "concurrent-owner",
      "blitz",
      5
    );
    const concurrentJoins = await Promise.allSettled([
      requests.joinPublicRequest(concurrentCandidate.id, "concurrent-player-a"),
      requests.joinPublicRequest(concurrentCandidate.id, "concurrent-player-b")
    ]);
    const successfulJoins = concurrentJoins.filter(
      result => result.status === "fulfilled"
    );
    const failedJoins = concurrentJoins.filter(
      result => result.status === "rejected"
    );
    assert(
      successfulJoins.length === 1 && failedJoins.length === 1,
      "При двух одновременных попытках заявку занимает ровно один игрок"
    );
    const afterConcurrentJoin = JSON.parse(
      await readFile(file, "utf8")
    ) as any[];
    const claimedConcurrent = afterConcurrentJoin.find(
      item => item.id === concurrentCandidate.id
    );
    assert(
      claimedConcurrent?.status === "joined" &&
        ["concurrent-player-a", "concurrent-player-b"].includes(
          claimedConcurrent.joinedByUserId
        ),
      "В заявке сохраняется только победивший участник"
    );
    await requests.joinPublicRequest(rollbackCandidate.id, "rollback-joiner");
    assert(
      (await requests.getPublicRequests("another-player")).every(
        item => item.id !== rollbackCandidate.id
      ),
      "Занятая заявка не показывается другим игрокам"
    );
    assert(
      await requests.rollbackJoinedPublicRequest(
        rollbackCandidate.id,
        "rollback-joiner"
      ),
      "Неудачное создание партии возвращает заявку в открытое состояние"
    );
    assert(
      (await requests.getPublicRequests("another-player")).some(
        item => item.id === rollbackCandidate.id
      ),
      "После отката заявку снова может увидеть другой игрок"
    );
    assert(
      !(await requests.rollbackJoinedPublicRequest(
        rollbackCandidate.id,
        "different-player"
      )),
      "Откат заявки запрещён постороннему игроку"
    );

    const legacy = {
      id: "legacy-expired-request",
      fromUserId: "legacy-owner",
      mode: "blitz",
      duration: 5,
      status: "open",
      createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      joinedByUserId: null,
      joinedAt: null
    };
    await writeFile(file, JSON.stringify([legacy]), "utf8");

    assert(
      (await requests.getPublicRequests("legacy-visitor")).length === 0,
      "Старые заявки без expiresAt также фильтруются по createdAt"
    );
    assert(
      await rejects(() => requests.joinPublicRequest(
        legacy.id,
        "legacy-visitor"
      )),
      "К просроченной старой заявке нельзя присоединиться"
    );

    console.log("\\nВсе тесты срока жизни открытых заявок пройдены.");
  } finally {
    if (originalDataDirectory === undefined) {
      delete process.env.DARK_CHESS_DATA_DIR;
    } else {
      process.env.DARK_CHESS_DATA_DIR = originalDataDirectory;
    }
    await rm(directory, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
