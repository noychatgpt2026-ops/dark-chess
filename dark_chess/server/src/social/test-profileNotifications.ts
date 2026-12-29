import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const previousDirectory = process.env.DARK_CHESS_DATA_DIR;
  const root = await mkdtemp(join(tmpdir(), "dark-chess-profile-notifications-"));
  const data = join(root, "data");
  process.env.DARK_CHESS_DATA_DIR = data;

  try {
    await mkdir(data, { recursive: true });
    await writeFile(join(data, "profiles.json"), JSON.stringify([
      {
        userId: "legacy-user",
        nickname: "Legacy",
        avatar: null,
        createdAt: "2020-01-01T00:00:00.000Z",
        nicknameHistory: []
      }
    ]), "utf8");

    const profiles = await import("./profiles");
    const legacy = await profiles.getProfile("legacy-user");
    assert(legacy?.notificationsEnabled === false,
      "Старые профили получают выключенные уведомления по умолчанию");

    const enabled = await profiles.setProfileNotificationsEnabled("legacy-user", true);
    assert(enabled.success && enabled.profile?.notificationsEnabled === true,
      "Настройка уведомлений включается и возвращается клиенту");

    const persistedEnabled = await profiles.getProfile("legacy-user");
    assert(persistedEnabled?.notificationsEnabled === true,
      "Включённая настройка сохраняется на сервере");

    const disabled = await profiles.setProfileNotificationsEnabled("legacy-user", false);
    assert(disabled.success && disabled.profile?.notificationsEnabled === false,
      "Настройку уведомлений можно выключить");

    const persistedDisabled = await profiles.getProfile("legacy-user");
    assert(persistedDisabled?.notificationsEnabled === false,
      "Выключенная настройка также сохраняется на сервере");

    const stored = JSON.parse(await readFile(join(data, "profiles.json"), "utf8"));
    assert(stored[0].notificationsEnabled === false,
      "Файл профилей содержит актуальное значение настройки");

    console.log("\nВсе тесты настройки push-уведомлений профиля пройдены.");
  } finally {
    if (previousDirectory === undefined) delete process.env.DARK_CHESS_DATA_DIR;
    else process.env.DARK_CHESS_DATA_DIR = previousDirectory;
    await rm(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
