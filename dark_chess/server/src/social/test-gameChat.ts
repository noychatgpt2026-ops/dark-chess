import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const originalDataDirectory = process.env.DARK_CHESS_DATA_DIR;
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-chat-"));

  try {
    process.env.DARK_CHESS_DATA_DIR = join(directory, "data");
    const chat = await import("./gameChat");

    const first = await chat.appendGameChatMessage(
      "game-chat-test",
      "white-player",
      "Белые",
      "Первое сообщение"
    );

    assert(first.length === 1, "Сообщение сохраняется в чате партии");
    assert(
      first[0].authorId === "white-player" &&
      first[0].text === "Первое сообщение" &&
      first[0].gameId === "game-chat-test",
      "У сообщения сохраняются автор, текст и ID партии"
    );

    const whiteUnread = await chat.getGameChatForPlayer(
      "game-chat-test",
      "white-player"
    );
    assert(
      whiteUnread.unreadCount === 0,
      "Автор не считает собственное сообщение непрочитанным"
    );

    const blackUnread = await chat.getGameChatForPlayer(
      "game-chat-test",
      "black-player"
    );
    assert(blackUnread.unreadCount === 1, "Соперник видит одно непрочитанное сообщение");

    const whiteRead = await chat.getGameChat(
      "game-chat-test",
      "white-player"
    );
    assert(
      whiteRead.messages.length === 1 && whiteRead.unreadCount === 0,
      "Чтение одним участником возвращает историю без непрочитанных"
    );

    const blackStillUnread = await chat.getGameChatForPlayer(
      "game-chat-test",
      "black-player"
    );
    assert(
      blackStillUnread.unreadCount === 1,
      "Отметка прочтения белыми не сбрасывает непрочитанное у чёрных"
    );

    await chat.appendGameChatMessage(
      "game-chat-test",
      "white-player",
      "Белые",
      "Второе сообщение"
    );

    const unreadAfterNewMessage = await chat.getGameChatForPlayer(
      "game-chat-test",
      "black-player"
    );
    assert(
      unreadAfterNewMessage.unreadCount === 2,
      "Новое сообщение увеличивает персональный счётчик непрочитанного"
    );

    const blackRead = await chat.markGameChatRead(
      "game-chat-test",
      "black-player"
    );
    assert(
      blackRead.messages.length === 2 && blackRead.unreadCount === 0,
      "Отметка прочтения обнуляет счётчик только прочитавшего участника"
    );

    const otherGame = await chat.getGameChatForPlayer(
      "different-game",
      "black-player"
    );
    assert(
      otherGame.messages.length === 0 && otherGame.unreadCount === 0,
      "Переписка одной партии не попадает в чат другой"
    );

    const unreadCounts = await chat.getGameChatUnreadCountsForPlayer(
      ["game-chat-test", "other-game", "missing-game"],
      "white-player"
    );
    assert(
      unreadCounts.get("game-chat-test") === 0 &&
      unreadCounts.get("other-game") === 1 &&
      unreadCounts.get("missing-game") === 0,
      "Пакетный запрос возвращает персональные счётчики непрочитанного по партиям"
    );

    const persisted = await chat.getGameChatForPlayer(
      "game-chat-test",
      "white-player"
    );
    assert(
      persisted.messages.length === 2,
      "Сообщения сохраняются и доступны после повторного чтения"
    );

    await chat.appendGameChatMessage(
      "other-game",
      "black-player",
      "Чёрные",
      "Чат другой партии"
    );
    await chat.deleteGameChat("game-chat-test");

    const deletedChat = await chat.getGameChatForPlayer(
      "game-chat-test",
      "white-player"
    );
    assert(
      deletedChat.messages.length === 0 && deletedChat.unreadCount === 0,
      "Чат несостоявшейся партии полностью удаляется"
    );

    const preservedOtherChat = await chat.getGameChatForPlayer(
      "other-game",
      "black-player"
    );
    assert(
      preservedOtherChat.messages.length === 1,
      "Удаление чата одной партии не затрагивает остальные партии"
    );

    for (let index = 0; index < 505; index++) {
      await chat.appendGameChatMessage(
        "bounded-game-chat",
        "white-player",
        "Белые",
        `Сообщение ${index}`
      );
    }
    const bounded = await chat.getGameChatForPlayer(
      "bounded-game-chat",
      "black-player"
    );
    assert(
      bounded.messages.length === 500,
      "История партии ограничивается последними 500 сообщениями"
    );
    assert(
      bounded.messages[0].text === "Сообщение 5" &&
      bounded.messages[499].text === "Сообщение 504",
      "После ограничения сохраняются самые новые сообщения"
    );

    console.log("\\nВсе тесты хранения, счётчика и удаления чата пройдены.");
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
