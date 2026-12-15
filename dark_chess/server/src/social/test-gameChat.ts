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

    const blackUnread = await chat.getGameChatForPlayer(
      "game-chat-test",
      "black-player"
    );
    assert(blackUnread.unreadCount === 1, "Соперник видит одно непрочитанное сообщение");

    const blackRead = await chat.getGameChat(
      "game-chat-test",
      "black-player"
    );
    assert(
      blackRead.messages.length === 1 && blackRead.unreadCount === 0,
      "Открытие чата отмечает сообщения прочитанными"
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
      unreadAfterNewMessage.unreadCount === 1,
      "Новое сообщение снова увеличивает счётчик непрочитанного"
    );

    const otherGame = await chat.getGameChatForPlayer(
      "different-game",
      "black-player"
    );
    assert(
      otherGame.messages.length === 0,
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

    console.log("\nВсе тесты хранения и счётчика чата пройдены.");
  } finally {
    process.chdir(originalDirectory);
    await rm(directory, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
