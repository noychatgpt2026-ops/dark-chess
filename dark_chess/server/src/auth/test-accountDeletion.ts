import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function readJson(path: string): Promise<any> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function run(): Promise<void> {
  const previousDirectory = process.env.DARK_CHESS_DATA_DIR;
  const root = await mkdtemp(join(tmpdir(), "dark-chess-account-delete-"));
  const data = join(root, "data");
  process.env.DARK_CHESS_DATA_DIR = data;

  try {
    await mkdir(join(data, "avatars"), { recursive: true });
    const userId = "user-to-delete";
    const opponentId = "opponent";
    const files: Record<string, unknown> = {
      "accounts.json": [
        { id: userId, login: "remove_me", passwordHash: "hash" },
        { id: opponentId, login: "opponent", passwordHash: "hash" }
      ],
      "sessions.json": [
        { userId, tokenHash: "a", expiresAt: Date.now() + 100000 },
        { userId: opponentId, tokenHash: "b", expiresAt: Date.now() + 100000 }
      ],
      "profiles.json": [
        { userId, nickname: "RemoveMe", nicknameHistory: [{ oldNickname: "Old" }] },
        { userId: opponentId, nickname: "Opponent" }
      ],
      "statistics.json": [
        { userId, blitz: { rating: 1200 } },
        { userId: opponentId, blitz: { rating: 1300 } }
      ],
      "completed-games.json": [{
        id: "finished-1",
        whitePlayerId: userId,
        blackPlayerId: opponentId,
        whiteNickname: "RemoveMe",
        blackNickname: "Opponent",
        winnerId: userId,
        result: "white_win",
        lastMoveAtByPlayer: { [userId]: "2026-01-01", [opponentId]: "2026-01-02" }
      }],
      "active-games.json": [{
        id: "active-1", whitePlayerId: userId, blackPlayerId: opponentId
      }],
      "invitations.json": [
        { fromUserId: userId, toUserId: opponentId },
        { fromUserId: opponentId, toUserId: "another" }
      ],
      "publicRequests.json": [
        { fromUserId: userId, joinedByUserId: null, status: "open" },
        { fromUserId: opponentId, joinedByUserId: userId, joinedAt: "now", status: "joined" }
      ],
      "rematch-offers.json": [
        { userId, opponentUserId: opponentId },
        { userId: opponentId, opponentUserId: "another" }
      ],
      "game-chats.json": [{
        gameId: "g1",
        messages: [
          { authorId: userId, text: "private" },
          { authorId: opponentId, text: "keep" }
        ],
        readAtByPlayer: { [userId]: "now", [opponentId]: "later" }
      }],
      "global-chat.json": [
        { authorId: userId, text: "remove" },
        { authorId: opponentId, text: "keep" }
      ],
      "global-chat-read-state.json": { [userId]: "now", [opponentId]: "later" },
      "moderation-reports.json": [
        { reporterId: userId, targetUserId: opponentId, messageText: "report by deleted user", details: "private reporter comment", status: "new" },
        { reporterId: opponentId, targetUserId: userId, messageText: "report about deleted user", details: "private target comment", status: "new" }
      ],
      "moderation-blocks.json": {
        [userId]: [opponentId],
        [opponentId]: [userId, "another"]
      },
      "moderation-suspensions.json": {
        [userId]: { suspendedAt: "2026-01-01T00:00:00.000Z" },
        [opponentId]: { suspendedAt: "2026-01-02T00:00:00.000Z" }
      }
    };

    for (const [name, value] of Object.entries(files)) {
      await writeFile(join(data, name), JSON.stringify(value), "utf8");
    }
    await writeFile(join(data, "avatars", userId + ".png"), "avatar");

    const deletion = await import("./accountDeletion");
    await deletion.deleteAccountData(userId);
    assert(!(await deletion.isAccountDeletionPending(userId)), "Журнал блокировки очищен после успешного удаления");

    const accounts = await readJson(join(data, "accounts.json"));
    assert(accounts.length === 1 && accounts[0].id === opponentId, "Удалён только нужный аккаунт");
    const sessions = await readJson(join(data, "sessions.json"));
    assert(sessions.length === 1 && sessions[0].userId === opponentId, "Сессии удалённого аккаунта отозваны");
    const profiles = await readJson(join(data, "profiles.json"));
    assert(profiles.length === 1 && profiles[0].userId === opponentId, "Профиль и история никнеймов удалены");
    const stats = await readJson(join(data, "statistics.json"));
    assert(stats.length === 1 && stats[0].userId === opponentId, "Персональная статистика удалена");

    const games = await readJson(join(data, "completed-games.json"));
    assert(games.length === 1 && games[0].whitePlayerId !== userId, "История партии соперника сохранена с обезличенным игроком");
    assert(games[0].whiteNickname === "Удалённый пользователь" && games[0].winnerId !== userId, "Никнейм и ID удалённого игрока заменены");
    assert(!(userId in games[0].lastMoveAtByPlayer), "Персональная активность удалённого игрока удалена");

    assert((await readJson(join(data, "active-games.json"))).length === 0, "Остаточная активная партия удалена");
    assert((await readJson(join(data, "invitations.json"))).length === 1, "Удалены только связанные приглашения");
    const requests = await readJson(join(data, "publicRequests.json"));
    assert(requests.length === 1 && requests[0].joinedByUserId === null, "Чужая заявка очищена от ссылки на аккаунт");
    const offers = await readJson(join(data, "rematch-offers.json"));
    assert(offers.length === 1 && offers[0].userId === opponentId, "Удалены только связанные предложения реванша");

    const gameChats = await readJson(join(data, "game-chats.json"));
    assert(gameChats[0].messages.length === 1 && gameChats[0].messages[0].authorId === opponentId, "Из игрового чата удалены только сообщения пользователя");
    assert(!(userId in gameChats[0].readAtByPlayer), "Удалено состояние прочтения игрового чата");
    assert((await readJson(join(data, "global-chat.json"))).length === 1, "Сообщения пользователя удалены из общего чата");
    const readState = await readJson(join(data, "global-chat-read-state.json"));
    assert(!(userId in readState) && readState[opponentId], "Удалено состояние прочтения общего чата");
    const reports = await readJson(join(data, "moderation-reports.json"));
    assert(reports.length === 2 && reports[0].reporterId === "deleted-user" && reports[0].messageText === "report by deleted user", "Материал жалобы сохранён, заявитель обезличен");
    assert(reports[1].targetUserId === "deleted-user", "Цель жалобы также обезличена");
    assert(reports.every((report: any) => report.details === ""), "Дополнительные комментарии к жалобам очищены");
    const blocks = await readJson(join(data, "moderation-blocks.json"));
    assert(!(userId in blocks) && !blocks[opponentId].includes(userId), "Удалены все связи блокировок");
    const suspensions = await readJson(join(data, "moderation-suspensions.json"));
    assert(!(userId in suspensions) && suspensions[opponentId], "Снято ограничение отправки сообщений удалённого аккаунта");
    let avatarMissing = false;
    try { await readFile(join(data, "avatars", userId + ".png")); }
    catch (error) { avatarMissing = (error as NodeJS.ErrnoException).code === "ENOENT"; }
    assert(avatarMissing, "Файл аватара удалён");

    // Re-running the cleanup is safe and does not damage the opponent's records.
    await deletion.deleteAccountData(userId);
    assert((await readJson(join(data, "accounts.json"))).length === 1, "Повторное выполнение идемпотентно");

    const interruptedUserId = "interrupted-user";
    const currentAccounts = await readJson(join(data, "accounts.json"));
    currentAccounts.push({ id: interruptedUserId, login: "interrupted", passwordHash: "hash" });
    await writeFile(join(data, "accounts.json"), JSON.stringify(currentAccounts), "utf8");
    await writeFile(
      join(data, "account-deletions.json"),
      JSON.stringify({ [interruptedUserId]: { startedAt: new Date().toISOString() } }),
      "utf8"
    );
    const accountsModule = await import("./accounts");
    const sessionsModule = await import("./sessions");
    assert(await accountsModule.loginAccount("interrupted", "anything") === null, "Аккаунт с незавершённым удалением не может войти");
    assert(await accountsModule.getAccountById(interruptedUserId) === null, "Аккаунт с незавершённым удалением скрыт по ID");
    assert(!(await accountsModule.getAllAccounts()).some(account => account.id === interruptedUserId), "Аккаунт с незавершённым удалением скрыт из списков");
    let sessionCreationBlocked = false;
    try { await sessionsModule.createSession(interruptedUserId); }
    catch { sessionCreationBlocked = true; }
    assert(sessionCreationBlocked, "Для аккаунта в процессе удаления нельзя создать новую сессию");

    const resumed = await deletion.resumePendingAccountDeletions();
    assert(resumed === 1, "После перезапуска обнаружено незавершённое удаление");
    const afterResume = await readJson(join(data, "accounts.json"));
    assert(!afterResume.some((account: any) => account.id === interruptedUserId), "Незавершённое удаление автоматически завершено");
    assert(!(await deletion.isAccountDeletionPending(interruptedUserId)), "Маркер прерванного удаления очищен после восстановления");

    // Simulate a real crash/failure after credentials were removed but before
    // profile cleanup. The marker must survive and startup recovery must finish.
    const partialUserId = "partial-user";
    const accountsAfterResume = await readJson(join(data, "accounts.json"));
    accountsAfterResume.push({ id: partialUserId, login: "partial", passwordHash: "hash" });
    await writeFile(join(data, "accounts.json"), JSON.stringify(accountsAfterResume), "utf8");
    const sessionsAfterResume = await readJson(join(data, "sessions.json"));
    sessionsAfterResume.push({ userId: partialUserId, tokenHash: "partial-token", expiresAt: Date.now() + 100000 });
    await writeFile(join(data, "sessions.json"), JSON.stringify(sessionsAfterResume), "utf8");
    const profilesBeforeFailure = await readJson(join(data, "profiles.json"));
    profilesBeforeFailure.push({ userId: partialUserId, nickname: "Partial" });
    await writeFile(join(data, "profiles.json"), JSON.stringify(profilesBeforeFailure), "utf8");
    await writeFile(join(data, "profiles.json"), "{broken-json", "utf8");

    let cleanupFailed = false;
    try { await deletion.deleteAccountData(partialUserId); }
    catch { cleanupFailed = true; }
    assert(cleanupFailed, "Повреждённое хранилище останавливает удаление без потери маркера");
    assert(await deletion.isAccountDeletionPending(partialUserId), "После частичного удаления остаётся маркер восстановления");
    assert(!(await readJson(join(data, "accounts.json"))).some((account: any) => account.id === partialUserId), "Частичное удаление уже удалило учётные данные");
    assert(!(await readJson(join(data, "sessions.json"))).some((session: any) => session.userId === partialUserId), "Частичное удаление уже отозвало сессии");

    await writeFile(join(data, "profiles.json"), JSON.stringify(profilesBeforeFailure), "utf8");
    const recoveredPartial = await deletion.resumePendingAccountDeletions();
    assert(recoveredPartial === 1, "Повторный запуск завершает удаление после ошибки хранилища");
    assert(!(await readJson(join(data, "profiles.json"))).some((profile: any) => profile.userId === partialUserId), "Восстановление удаляет профиль после частичного сбоя");
    assert(!(await deletion.isAccountDeletionPending(partialUserId)), "После восстановления частичного удаления маркер снят");

    console.log("\nВсе тесты удаления аккаунта пройдены.");
  } finally {
    if (previousDirectory === undefined) delete process.env.DARK_CHESS_DATA_DIR;
    else process.env.DARK_CHESS_DATA_DIR = previousDirectory;
    await rm(root, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
