import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const originalDataDirectory = process.env.DARK_CHESS_DATA_DIR;
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-moderation-"));
  try {
    process.env.DARK_CHESS_DATA_DIR = join(directory, "data");
    const moderation = await import("./moderation");
    const chat = await import("./gameChat");

    const blocked = await moderation.setUserBlocked("reader", "muted-user", true);
    assert(blocked.success && blocked.blocked, "Блокировка другого пользователя сохраняется");
    assert((await moderation.getBlockedUserIds("reader")).includes("muted-user"), "Список блокировок доступен после записи");
    assert(await moderation.isUserBlocked("reader", "muted-user"), "Проверка блокировки работает");
    assert(!(await moderation.isUserBlocked("muted-user", "reader")), "Блокировка односторонняя");
    assert(!(await moderation.setUserBlocked("reader", "reader", true)).success, "Самоблокировка запрещена");

    await chat.appendGameChatMessage("moderation-game", "muted-user", "Игнорируемый", "Скрытое сообщение");
    await chat.appendGameChatMessage("moderation-game", "other-user", "Другой", "Обычное сообщение");
    const gameUnread = await chat.getGameChatForPlayer("moderation-game", "reader", ["muted-user"]);
    assert(gameUnread.unreadCount === 1, "Непрочитанные сообщения заблокированных авторов исключены");
    const gameCounts = await chat.getGameChatUnreadCountsForPlayer(["moderation-game"], "reader", ["muted-user"]);
    assert(gameCounts.get("moderation-game") === 1, "Пакетный счётчик исключает заблокированных авторов");

    await chat.appendGlobalChatMessage("muted-user", "Игнорируемый", "Скрытое сообщение");
    await chat.appendGlobalChatMessage("other-user", "Другой", "Обычное сообщение");
    assert(
      await chat.getGlobalChatUnreadCountForPlayer("reader", ["muted-user"]) === 1,
      "Счётчик общего чата исключает заблокированных авторов"
    );

    const report = {
      reporterId: "reader",
      targetUserId: "other-user",
      chatType: "global" as const,
      chatId: null,
      messageId: "message-1",
      messageText: "Нарушающее правила сообщение",
      reason: "Оскорбления",
      details: "Пояснение"
    };
    const first = await moderation.createChatModerationReport(report);
    assert(first.success && first.duplicate === false && !!first.reportId, "Жалоба сохраняется с ID");
    const duplicate = await moderation.createChatModerationReport(report);
    assert(duplicate.success && duplicate.duplicate === true && duplicate.reportId === first.reportId, "Повторная жалоба не дублируется");
    assert(
      !(await moderation.createChatModerationReport({ ...report, reporterId: "other-user", targetUserId: "other-user" })).success,
      "Жалоба на собственное сообщение отклоняется"
    );
    assert(
      !(await moderation.createChatModerationReport({ ...report, reason: "" })).success,
      "Жалоба без причины отклоняется"
    );
    const unblocked = await moderation.setUserBlocked("reader", "muted-user", false);
    assert(unblocked.success && !unblocked.blocked, "Блокировку можно снять");
    console.log("\\nВсе тесты модерации чатов пройдены.");
  } finally {
    if (originalDataDirectory === undefined) delete process.env.DARK_CHESS_DATA_DIR;
    else process.env.DARK_CHESS_DATA_DIR = originalDataDirectory;
    await rm(directory, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
