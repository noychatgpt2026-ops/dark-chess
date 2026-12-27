import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function readAccounts(path: string): Promise<any[]> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function run(): Promise<void> {
  const previousDirectory = process.env.DARK_CHESS_DATA_DIR;
  const root = await mkdtemp(join(tmpdir(), "dark-chess-account-activity-"));
  const data = join(root, "data");
  process.env.DARK_CHESS_DATA_DIR = data;

  try {
    await mkdir(data, { recursive: true });
    const twoYearsAgo = new Date();
    twoYearsAgo.setUTCFullYear(twoYearsAgo.getUTCFullYear() - 2);
    twoYearsAgo.setUTCDate(twoYearsAgo.getUTCDate() - 1);
    const old = twoYearsAgo.toISOString();
    const now = new Date().toISOString();

    await writeFile(join(data, "accounts.json"), JSON.stringify([
      { id: "legacy", login: "legacy", passwordHash: "x", createdAt: "2019-01-01T00:00:00.000Z" },
      { id: "stale", login: "stale", passwordHash: "x", createdAt: "2019-01-01T00:00:00.000Z", lastActivityAt: old },
      { id: "fresh", login: "fresh", passwordHash: "x", createdAt: "2019-01-01T00:00:00.000Z", lastActivityAt: now },
      { id: "stale-pending", login: "pending", passwordHash: "x", createdAt: "2019-01-01T00:00:00.000Z", lastActivityAt: old }
    ]), "utf8");

    const accounts = await import("./accounts");
    const updated = await accounts.initializeAccountActivityTracking();
    assert(updated === 1, "Для старого аккаунта без даты активности выполнена безопасная миграция");

    const migrated = await readAccounts(join(data, "accounts.json"));
    const legacy = migrated.find(account => account.id === "legacy");
    assert(Date.now() - Date.parse(legacy.lastActivityAt) < 60_000, "Старый аккаунт получает двухлетний льготный период с запуска новой версии");

    const cutoff = new Date();
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
    const initialInactive = await accounts.getInactiveAccountIds(cutoff);
    assert(initialInactive.includes("stale"), "Аккаунт с последней активностью старше двух лет попадает в кандидаты");
    assert(!initialInactive.includes("legacy") && !initialInactive.includes("fresh"), "Новые и мигрированные аккаунты не попадают в кандидаты");

    await accounts.recordAccountActivity("stale");
    const afterActivity = await readAccounts(join(data, "accounts.json"));
    const refreshed = afterActivity.find(account => account.id === "stale");
    assert(Date.now() - Date.parse(refreshed.lastActivityAt) < 60_000, "Активность обновляется серверным временем");
    assert(!(await accounts.getInactiveAccountIds(cutoff)).includes("stale"), "Недавняя активность исключает аккаунт из автоматического удаления");

    const marked = await accounts.markAccountDeletionPendingIfInactive("stale-pending", cutoff);
    assert(marked, "Неактивный аккаунт повторно проверяется и получает маркер удаления");
    await accounts.recordAccountActivity("stale-pending");
    const afterPending = await readAccounts(join(data, "accounts.json"));
    const pending = afterPending.find(account => account.id === "stale-pending");
    assert(pending.lastActivityAt === old, "После установки маркера активность не может отменить начатое удаление");
    assert(!(await accounts.getInactiveAccountIds(cutoff)).includes("stale-pending"), "Аккаунт с маркером удаления не предлагается повторно");

    const raced = await accounts.markAccountDeletionPendingIfInactive("stale", cutoff);
    assert(!raced, "Повторная проверка не помечает аккаунт, который уже стал активным");

    console.log("\nВсе тесты учёта активности аккаунтов пройдены.");
  } finally {
    if (previousDirectory === undefined) delete process.env.DARK_CHESS_DATA_DIR;
    else process.env.DARK_CHESS_DATA_DIR = previousDirectory;
    await rm(root, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
