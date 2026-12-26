import { mkdtemp, rm } from "node:fs/promises";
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
  const directory = await mkdtemp(join(tmpdir(), "dark-chess-invitations-"));

  try {
    process.env.DARK_CHESS_DATA_DIR = join(directory, "data");
    const invitations = await import("./invitations");

    const invitation = await invitations.createInvitation(
      "sender",
      "recipient",
      "blitz",
      5
    );

    assert(
      await rejects(() => invitations.createInvitation(
        "recipient",
        "sender",
        "blitz",
        5
      )),
      "Встречное приглашение не создаётся, пока между игроками уже есть pending-заявка"
    );

    await invitations.respondToInvitation(
      invitation.id,
      "recipient",
      true
    );

    assert(
      (await invitations.getUserInvitations("sender")).find(
        item => item.id === invitation.id
      )?.status === "accepted",
      "Принятое приглашение получает статус accepted"
    );

    assert(
      !(await invitations.rollbackAcceptedInvitation(
        invitation.id,
        "different-user"
      )),
      "Откат принятого приглашения запрещён постороннему игроку"
    );

    assert(
      await invitations.rollbackAcceptedInvitation(
        invitation.id,
        "recipient"
      ),
      "При ошибке создания партии принятое приглашение возвращается в pending"
    );

    assert(
      (await invitations.getUserInvitations("recipient")).find(
        item => item.id === invitation.id
      )?.status === "pending",
      "Возвращённое приглашение снова доступно адресату"
    );

    assert(
      !(await invitations.rollbackAcceptedInvitation(
        invitation.id,
        "recipient"
      )),
      "Повторный откат уже возвращённого приглашения ничего не меняет"
    );

    console.log("\\nВсе тесты отката приглашений пройдены.");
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
