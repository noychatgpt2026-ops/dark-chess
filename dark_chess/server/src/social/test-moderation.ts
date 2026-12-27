import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
    const gameMessages = await chat.appendGameChatMessage("moderation-game", "other-user", "Другой", "Обычное сообщение");
    const gameUnread = await chat.getGameChatForPlayer("moderation-game", "reader", ["muted-user"]);
    assert(gameUnread.unreadCount === 1, "Непрочитанные сообщения заблокированных авторов исключены");
    const gameCounts = await chat.getGameChatUnreadCountsForPlayer(["moderation-game"], "reader", ["muted-user"]);
    assert(gameCounts.get("moderation-game") === 1, "Пакетный счётчик исключает заблокированных авторов");

    await chat.appendGlobalChatMessage("muted-user", "Игнорируемый", "Скрытое сообщение");
    const globalMessages = await chat.appendGlobalChatMessage("other-user", "Другой", "Обычное сообщение");
    assert(
      await chat.getGlobalChatUnreadCountForPlayer("reader", ["muted-user"]) === 1,
      "Счётчик общего чата исключает заблокированных авторов"
    );

    const report = {
      reporterId: "reader",
      targetUserId: "other-user",
      chatType: "global" as const,
      chatId: null,
      messageId: globalMessages[globalMessages.length - 1].id,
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
    const removedGlobal = await moderation.removeReportedMessage(first.reportId!);
    assert(removedGlobal.success && removedGlobal.removed, "Модератор удаляет точное сообщение общего чата по жалобе");
    const globalAfterRemoval = await chat.getGlobalChat();
    assert(!globalAfterRemoval.some(message => message.id === report.messageId), "Удалённое сообщение больше не выдаётся из общего чата");
    const reviewedReports = await moderation.getModerationReports("reviewed");
    assert(reviewedReports.some(item => item.id === first.reportId), "Удаление сообщения автоматически отмечает жалобу рассмотренной");

    const gameReport = await moderation.createChatModerationReport({
      ...report,
      chatType: "game",
      chatId: "moderation-game",
      messageId: gameMessages[gameMessages.length - 1].id,
      messageText: "Сообщение в игровом чате"
    });
    assert(gameReport.success && !!gameReport.reportId, "Жалоба на сообщение игрового чата сохраняется");
    const removedGame = await moderation.removeReportedMessage(gameReport.reportId!);
    assert(removedGame.success && removedGame.removed, "Модератор удаляет точное сообщение игрового чата");
    const gameAfterRemoval = await chat.getGameChatForPlayer("moderation-game", "reader");
    assert(!gameAfterRemoval.messages.some(message => message.id === gameMessages[gameMessages.length - 1].id), "Удалённое сообщение исчезает из истории партии");

    assert(await moderation.setChatPostingSuspended("suspended-user", true), "Оператор может временно ограничить отправку сообщений");
    assert(await moderation.isChatPostingSuspended("suspended-user"), "Ограничение отправки сообщений применяется");
    assert(await moderation.setChatPostingSuspended("suspended-user", false), "Оператор может снять ограничение отправки сообщений");
    assert(!(await moderation.isChatPostingSuspended("suspended-user")), "После снятия ограничения отправка снова разрешена");

    const reportsPath = join(process.env.DARK_CHESS_DATA_DIR!, "moderation-reports.json");
    const storedReports = JSON.parse(await readFile(reportsPath, "utf8"));
    const expiredReport = storedReports.find((item: any) => item.id === first.reportId);
    expiredReport.createdAt = "2020-01-01T00:00:00.000Z";
    await writeFile(reportsPath, JSON.stringify(storedReports), "utf8");
    const reportCutoff = new Date();
    reportCutoff.setUTCFullYear(reportCutoff.getUTCFullYear() - 2);
    const expiredCount = await moderation.purgeExpiredModerationReports(reportCutoff);
    assert(expiredCount === 1, "Рассмотренные жалобы старше двух лет автоматически удаляются");
    const remainingReports = await moderation.getModerationReports();
    assert(!remainingReports.some(item => item.id === first.reportId) && remainingReports.some(item => item.id === gameReport.reportId), "Новые жалобы сохраняются, пока не истёк срок хранения");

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
