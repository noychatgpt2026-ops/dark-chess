import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";

type Message = Record<string, any>;
type Client = {
  socket: WebSocket;
  messages: Message[];
  send(message: Record<string, unknown>): void;
  waitFor(predicate: (message: Message) => boolean, description: string, timeoutMs?: number): Promise<Message>;
};

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

function connect(url: string): Promise<Client> {
  return new Promise((resolveClient, reject) => {
    const socket = new WebSocket(url);
    const messages: Message[] = [];
    const consumed = new Set<number>();
    const waiters: Array<{
      predicate: (m: Message) => boolean;
      resolve: (m: Message) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    socket.on("message", raw => {
      let message: Message;
      try { message = JSON.parse(raw.toString()) as Message; } catch { return; }
      messages.push(message);
      for (let i = 0; i < waiters.length; i++) {
        if (waiters[i].predicate(message)) {
          const waiter = waiters.splice(i, 1)[0];
          clearTimeout(waiter.timer);
          consumed.add(messages.length - 1);
          waiter.resolve(message);
          break;
        }
      }
    });

    socket.once("open", () => resolveClient({
      socket,
      messages,
      send(message) {
        if (socket.readyState !== WebSocket.OPEN) throw new Error("WebSocket is not open");
        socket.send(JSON.stringify(message));
      },
      waitFor(predicate, description, timeoutMs = 8000) {
        const index = messages.findIndex((m, i) => !consumed.has(i) && predicate(m));
        if (index >= 0) {
          consumed.add(index);
          return Promise.resolve(messages[index]);
        }
        return new Promise((resolveMessage, rejectMessage) => {
          const waiter = {
            predicate,
            resolve: resolveMessage,
            reject: rejectMessage,
            timer: setTimeout(() => {
              const i = waiters.indexOf(waiter);
              if (i >= 0) waiters.splice(i, 1);
              rejectMessage(new Error(`Timeout waiting for ${description}: ${JSON.stringify(messages.slice(-10))}`));
            }, timeoutMs)
          };
          waiters.push(waiter);
        });
      }
    }));

    socket.once("error", reject);
  });
}

async function register(url: string, login: string): Promise<Client> {
  const client = await connect(url);
  client.send({
    type: "register",
    login,
    password: "integration-test-password",
    acceptedTerms: true,
    acceptedPersonalDataConsent: true,
    termsVersion: "1.0",
    privacyPolicyVersion: "1.0",
    personalDataConsentVersion: "1.0"
  });
  await client.waitFor(m => m.type === "auth_success", "account registration");
  return client;
}

async function close(client: Client | null): Promise<void> {
  if (!client || client.socket.readyState === WebSocket.CLOSED) return;
  await new Promise<void>(resolveClose => {
    const timer = setTimeout(() => { client.socket.terminate(); resolveClose(); }, 1000);
    client.socket.once("close", () => { clearTimeout(timer); resolveClose(); });
    client.socket.close();
  });
}

async function waitForServer(child: ChildProcessWithoutNullStreams): Promise<void> {
  await new Promise<void>((resolveReady, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Server startup timeout: ${output}`)), 15000);
    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.includes("Шахматный сервер запущен")) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    child.stderr.on("data", chunk => { output += chunk.toString(); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`Server exited ${code}: ${output}`));
      }
    });
  });
}

async function run(): Promise<void> {
  const root = process.cwd();
  const temp = await mkdtemp(join(tmpdir(), "dark-chess-move-replay-"));
  const child = spawn(
    process.execPath,
    [resolve(root, "node_modules/tsx/dist/cli.mjs"), resolve(root, "server.ts")],
    {
      cwd: temp,
      env: { ...process.env, DARK_CHESS_HEARTBEAT_INTERVAL_MS: "60000" },
      stdio: ["pipe", "pipe", "pipe"]
    }
  );

  let white: Client | null = null;
  let black: Client | null = null;

  try {
    await waitForServer(child);
    const url = "ws://127.0.0.1:3000";
    const suffix = randomUUID().replace(/-/g, "").slice(0, 9);
    white = await register(url, `mw${suffix}`);
    black = await register(url, `mb${suffix}`);

    white.send({ type: "create_public_request", mode: "blitz", duration: 5 });
    const request = await white.waitFor(m => m.type === "public_request_created", "public game request");
    const requestId = request.request?.id;
    assert(typeof requestId === "string", "Тестовая партия создана");

    black.send({ type: "join_public_request", requestId });
    const blackInitial = await black.waitFor(
      m => m.type === "game_state" && typeof m.gameId === "string",
      "black initial game state"
    );
    const gameId = blackInitial.gameId as string;
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId, "white initial game state");

    // Чёрные пытаются сделать ход до первого хода белых.
    black.send({
      type: "move",
      from: { row: 1, col: 4 },
      to: { row: 3, col: 4 }
    });
    const outOfTurnError = await black.waitFor(
      m => m.type === "error" && m.action === "move",
      "black move rejected before white's first move"
    );
    assert(
      outOfTurnError.message === "Сейчас ход другого игрока.",
      "Игрок не может сделать ход до наступления своей очереди"
    );

    const firstMove = {
      type: "move",
      from: { row: 6, col: 4 },
      to: { row: 4, col: 4 }
    };

    // Два одинаковых сообщения отправляются подряд, до получения ответа на первое.
    white.send(firstMove);
    white.send(firstMove);

    const accepted = await white.waitFor(
      m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 2,
      "exactly one accepted white move"
    );
    const duplicateError = await white.waitFor(
      m => m.type === "error" && m.action === "move",
      "second concurrent identical move rejected"
    );
    assert(accepted.historyLength === 2, "Повторная отправка не добавляет второй ход в историю");
    assert(
      duplicateError.message === "Сейчас ход другого игрока.",
      "Второй параллельный ход отклоняется после повторной проверки очереди внутри блокировки партии"
    );

    const acceptedCount = white.messages.filter(
      m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 2
    ).length;
    assert(acceptedCount === 1, "На повторную отправку пришло ровно одно подтверждение принятого хода");

    // Повторяем уже после подтверждения первого хода.
    white.send(firstMove);
    const replayError = await white.waitFor(
      m => m.type === "error" && m.action === "move",
      "sequential replay rejected"
    );
    assert(
      replayError.message === "Сейчас ход другого игрока.",
      "Повтор уже обработанного хода отклоняется и после завершения первой обработки"
    );

    black.send({
      type: "move",
      from: { row: 1, col: 4 },
      to: { row: 3, col: 4 }
    });
    const blackMove = await black.waitFor(
      m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 3,
      "black makes the next legal move"
    );
    assert(
      blackMove.historyLength === 3,
      "После отклонения дубликатов соперник может нормально сделать следующий ход"
    );

    // Делаем ещё по одному ходу, чтобы сдача должна была попасть в архив.
    white.send({ type: "move", from: { row: 7, col: 6 }, to: { row: 5, col: 5 } });
    const whiteSecondMove = await white.waitFor(
      m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 4,
      "white second move"
    );
    assert(whiteSecondMove.historyLength === 4, "Второй ход белых записан в историю");

    black.send({ type: "move", from: { row: 0, col: 1 }, to: { row: 2, col: 2 } });
    const blackSecondMove = await black.waitFor(
      m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 5,
      "black second move"
    );
    assert(blackSecondMove.historyLength === 5, "Второй ход чёрных записан в историю");

    white.send({ type: "resign" });
    const completed = await white.waitFor(
      m => m.type === "game_state" && m.gameId === gameId && m.completedAt != null,
      "completed game after resignation"
    );
    assert(completed.winner === "black" && completed.completionReason === "resignation",
      "Сдача завершает партию в пользу соперника с правильной причиной");

    white.send({ type: "get_game_tables" });
    const tables = await white.waitFor(
      m => m.type === "game_tables" && Array.isArray(m.myGames) &&
        m.myGames.some((game: Message) =>
          game.gameId === gameId &&
          game.status === "Завершена" &&
          game.result === "0–1" &&
          game.isArchived === true
        ),
      "completed game with the final result in personal archive"
    );
    const archivedRow = tables.myGames.find((game: Message) => game.gameId === gameId);
    assert(archivedRow?.status === "Завершена" && archivedRow?.result === "0–1" &&
      archivedRow?.isArchived === true,
      "Завершённая партия присутствует в личной истории с правильным результатом. " +
      `Получена запись: ${JSON.stringify(archivedRow ?? null)}`);

    white.send({ type: "select_game", gameId });
    const replayState = await white.waitFor(
      m => m.type === "game_state" && m.gameId === gameId && m.completedAt != null,
      "completed game reopened from history"
    );
    assert(replayState.winner === "black" && replayState.visible?.every(
      (row: boolean[]) => row.every(Boolean)),
      "При повторном открытии завершённой партии видна финальная позиция целиком");

    white.send({ type: "get_history" });
    const replayHistory = await white.waitFor(
      m => m.type === "game_history" && m.gameId === gameId,
      "full completed game history"
    );
    assert(Array.isArray(replayHistory.entries) && replayHistory.entries.length === 5 &&
      replayHistory.entries.at(-1)?.winner === "black",
      "Повтор партии содержит все ходы и правильную финальную позицию");

    console.log("\\nВсе тесты повторной отправки, архива и повтора партии пройдены.");
  } finally {
    await close(black);
    await close(white);
    if (child.exitCode === null) {
      await new Promise<void>(resolveExit => {
        const timer = setTimeout(() => { child.kill("SIGKILL"); resolveExit(); }, 3000);
        child.once("exit", () => { clearTimeout(timer); resolveExit(); });
        child.kill("SIGTERM");
      });
    }
    await rm(temp, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
