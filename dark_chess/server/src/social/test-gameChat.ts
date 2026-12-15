import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const originalDirectory = process.cwd();
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-chat-"));

  try {
    process.chdir(directory);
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

    const persisted = await chat.getGameChatForPlayer(
      "game-chat-test",
      "white-player"
    );
    assert(
      persisted.messages.length === 2,
      "Сообщения сохраняются и доступны после повторного чтения"
    );

    console.log("\\nВсе тесты хранения и счётчика чата пройдены.");
  } finally {
    process.chdir(originalDirectory);
    await rm(directory, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
