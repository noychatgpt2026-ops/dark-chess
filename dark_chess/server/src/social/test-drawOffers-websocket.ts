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
    const waiters: Array<{ predicate: (m: Message) => boolean; resolve: (m: Message) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }> = [];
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
      socket, messages,
      send(message) {
        if (socket.readyState !== WebSocket.OPEN) throw new Error("WebSocket is not open");
        socket.send(JSON.stringify(message));
      },
      waitFor(predicate, description, timeoutMs = 8000) {
        const index = messages.findIndex((m, i) => !consumed.has(i) && predicate(m));
        if (index >= 0) { consumed.add(index); return Promise.resolve(messages[index]); }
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

async function login(url: string, login: string): Promise<Client> {
  const client = await connect(url);
  client.send({ type: "login", login, password: "integration-test-password" });
  await client.waitFor(m => m.type === "auth_success", "account login");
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
      if (output.includes("Шахматный сервер запущен")) { clearTimeout(timer); resolveReady(); }
    });
    child.stderr.on("data", chunk => { output += chunk.toString(); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => {
      if (code !== null && code !== 0) { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${output}`)); }
    });
  });
}

async function run(): Promise<void> {
  const root = process.cwd();
  const temp = await mkdtemp(join(tmpdir(), "dark-chess-draw-ws-"));
  const child = spawn(process.execPath, [resolve(root, "node_modules/tsx/dist/cli.mjs"), resolve(root, "server.ts")], {
    cwd: temp,
    env: { ...process.env, DARK_CHESS_HEARTBEAT_INTERVAL_MS: "60000" },
    stdio: ["pipe", "pipe", "pipe"]
  });
  let white: Client | null = null;
  let black: Client | null = null;
  try {
    await waitForServer(child);
    const url = "ws://127.0.0.1:3000";
    const suffix = randomUUID().replace(/-/g, "").slice(0, 9);
    white = await register(url, `dw${suffix}`);
    black = await register(url, `db${suffix}`);

    white.send({ type: "create_public_request", mode: "blitz", duration: 5 });
    const request = await white.waitFor(m => m.type === "public_request_created", "public game request");
    const requestId = request.request?.id;
    assert(typeof requestId === "string", "Тестовая партия создана");
    black.send({ type: "join_public_request", requestId });
    const blackState = await black.waitFor(m => m.type === "game_state" && typeof m.gameId === "string", "black initial game state");
    const gameId = blackState.gameId as string;
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId, "white initial game state");

    // Предложения ничьей разрешены только после запуска игровых часов.
    white.send({ type: "move", from: { row: 6, col: 4 }, to: { row: 4, col: 4 } });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 2, "first white move");
    black.send({ type: "move", from: { row: 1, col: 4 }, to: { row: 3, col: 4 } });
    const startedState = await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 3, "first black move and clock activation");
    assert(startedState.isActive === true && startedState.clock?.isRunning === true, "Часы запускаются до тестирования предложений ничьей");

    // Ожидающее предложение восстанавливается после переподключения адресата.
    white.send({ type: "offer_draw" });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "white", "offer before recipient reconnect");
    await close(black);
    black = await login(url, `db${suffix}`);
    const reconnectedState = await black.waitFor(m => m.type === "game_state" && m.gameId === gameId, "game state after recipient reconnect");
    assert(reconnectedState.drawOfferBy === "white", "Предложение ничьей восстанавливается у адресата после переподключения");

    // Переключение между двумя активными партиями не должно переносить предложение ничьей.
    black.send({ type: "create_public_request", mode: "blitz", duration: 5 });
    const secondRequest = await black.waitFor(m => m.type === "public_request_created", "second public game request");
    const secondRequestId = secondRequest.request?.id;
    assert(typeof secondRequestId === "string", "Вторая тестовая партия создана");
    white.send({ type: "join_public_request", requestId: secondRequestId });
    const secondBlackState = await black.waitFor(m => m.type === "game_state" && m.gameId !== gameId, "second game state for black");
    const secondGameId = secondBlackState.gameId as string;
    await white.waitFor(m => m.type === "game_state" && m.gameId === secondGameId, "second game state for white");
    white.send({ type: "select_game", gameId });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId, "white returns to first active game");

    white.send({ type: "offer_draw" });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "white", "offer in first game before switching");
    const beforeSelectSecond = black.messages.length;
    black.send({ type: "select_game", gameId: secondGameId });
    const selectedSecond = await black.waitFor(m => black!.messages.indexOf(m) >= beforeSelectSecond && m.type === "game_state" && m.gameId === secondGameId, "select second active game");
    const beforeSecondChat = black.messages.length;
    await black.waitFor(m => black!.messages.indexOf(m) >= beforeSecondChat && m.type === "game_chat" && m.gameId === secondGameId, "second game selection fully completed");
    assert(selectedSecond.drawOfferBy === null, "Во второй партии нет предложения ничьей из первой партии");
    const beforeReturnFirst = black.messages.length;
    black.send({ type: "select_game", gameId });
    const selectedFirst = await black.waitFor(m => black!.messages.indexOf(m) >= beforeReturnFirst && m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "white", "return to first active game");
    const beforeFirstChat = black.messages.length;
    await black.waitFor(m => black!.messages.indexOf(m) >= beforeFirstChat && m.type === "game_chat" && m.gameId === gameId, "first game selection fully completed");
    assert(selectedFirst.drawOfferBy === "white", "При возврате в первую партию её ожидающее предложение восстановлено");
    black.send({ type: "decline_draw" });
    await white.waitFor(m => m.type === "draw_offer_declined" && m.gameId === gameId, "clear switching test offer");
    await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === null, "switching test offer cleared");

    // После переключения явно выбираем первую партию на обоих клиентах,
    // чтобы следующие проверки не зависели от порядка доставки событий.
    const beforeWhiteReselect = white.messages.length;
    white.send({ type: "select_game", gameId });
    await white.waitFor(m => white!.messages.indexOf(m) >= beforeWhiteReselect && m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === null, "white reselects first game");
    const beforeWhiteChat = white.messages.length;
    await white.waitFor(m => white!.messages.indexOf(m) >= beforeWhiteChat && m.type === "game_chat" && m.gameId === gameId, "white selection fully completed");
    const beforeBlackReselect = black.messages.length;
    black.send({ type: "select_game", gameId });
    await black.waitFor(m => black!.messages.indexOf(m) >= beforeBlackReselect && m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === null, "black reselects first game");
    const beforeBlackChat = black.messages.length;
    await black.waitFor(m => black!.messages.indexOf(m) >= beforeBlackChat && m.type === "game_chat" && m.gameId === gameId, "black selection fully completed");

    // Offer -> second offer rejected -> recipient declines -> offerer notified.
    white.send({ type: "offer_draw" });
    const offerState = await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "white", "white draw offer state");
    assert(offerState.drawOfferBy === "white", "Белые создают предложение ничьей");
    white.send({ type: "offer_draw" });
    const samePlayerDuplicateOffer = await white.waitFor(m => m.type === "error" && m.action === "offer_draw", "same player duplicate offer rejected");
    assert(samePlayerDuplicateOffer.message === "Предложение ничьей уже ожидает ответа.", "Повторная отправка предложения тем же игроком не создаёт второе предложение");
    black.send({ type: "offer_draw" });
    const duplicateError = await black.waitFor(m => m.type === "error" && m.action === "offer_draw", "opposing duplicate offer rejected");
    assert(duplicateError.message === "Предложение ничьей уже ожидает ответа.", "Встречное предложение блокируется, пока первое ожидает ответа");
    black.send({ type: "decline_draw" });
    const declined = await white.waitFor(m => m.type === "draw_offer_declined" && m.gameId === gameId, "offerer notified about decline");
    assert(declined.gameId === gameId, "Отказ адресата приходит инициатору");
    const clearedAfterDecline = await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === null, "draw offer cleared after decline");
    assert(clearedAfterDecline.drawOfferBy === null, "После отказа предложение очищено у обоих игроков");

    // Offer -> withdraw -> recipient cannot accept a withdrawn offer.
    white.send({ type: "offer_draw" });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "white", "second offer state");
    white.send({ type: "withdraw_draw_offer" });
    const withdrawn = await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === null, "withdrawn offer broadcast");
    assert(withdrawn.drawOfferBy === null, "Инициатор может отозвать предложение");
    black.send({ type: "accept_draw" });
    const noOfferError = await black.waitFor(m => m.type === "error" && m.action === "accept_draw", "accept without offer rejected");
    assert(noOfferError.message === "Нет предложения ничьей от соперника.", "Нельзя принять отозванное предложение");

    // Обычный ход адресата автоматически снимает предложение.
    white.send({ type: "offer_draw" });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "white" && m.historyLength === 3, "offer before recipient normal move");
    white.send({ type: "move", from: { row: 6, col: 3 }, to: { row: 4, col: 3 } });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 4, "offerer makes a move");
    black.send({ type: "move", from: { row: 0, col: 6 }, to: { row: 2, col: 5 } });
    const afterRecipientMove = await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 5 && m.drawOfferBy === null, "recipient normal move clears offer");
    const normalExpired = await white.waitFor(m => m.type === "draw_offer_expired" && m.gameId === gameId, "offerer notified after recipient normal move");
    assert(afterRecipientMove.drawOfferBy === null && normalExpired.gameId === gameId, "Обычный ход адресата автоматически отменяет предложение и уведомляет инициатора");

    // Автоматически исполненный premove адресата также снимает предложение.
    white.send({ type: "move", from: { row: 6, col: 2 }, to: { row: 4, col: 2 } });
    await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 6, "prepare black turn for premove");
    black.send({ type: "offer_draw" });
    await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "black" && m.historyLength === 6, "black offer before white premove");
    white.send({ type: "set_premove", from: { row: 7, col: 1 }, to: { row: 5, col: 2 } });
    await white.waitFor(m => m.type === "premove_set" && m.gameId === gameId, "white premove registered");
    black.send({ type: "move", from: { row: 1, col: 0 }, to: { row: 2, col: 0 } });
    const premoveExecuted = await white.waitFor(m => m.type === "premove_executed" && m.gameId === gameId, "black move triggers and executes white premove");
    const premoveExpired = await black.waitFor(m => m.type === "draw_offer_expired" && m.gameId === gameId, "offerer notified after recipient premove");
    const afterPremove = await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.historyLength === 8 && m.drawOfferBy === null, "premove clears draw offer");
    assert(premoveExecuted.gameId === gameId && premoveExpired.gameId === gameId && afterPremove.drawOfferBy === null, "Автоматический premove адресата отменяет предложение и уведомляет инициатора");

    // Offer -> accept -> both receive completed draw.
    black.send({ type: "offer_draw" });
    await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && m.drawOfferBy === "black", "black draw offer state");
    // Два почти одновременных принятия не должны завершить партию дважды.
    white.send({ type: "accept_draw" });
    white.send({ type: "accept_draw" });
    const whiteCompleted = await white.waitFor(m => m.type === "game_state" && m.gameId === gameId && typeof m.completedAt === "string", "white receives completed draw");
    const duplicateAcceptError = await white.waitFor(m => m.type === "error" && m.action === "accept_draw", "second concurrent accept rejected");
    const blackCompleted = await black.waitFor(m => m.type === "game_state" && m.gameId === gameId && typeof m.completedAt === "string", "black receives completed draw");
    assert(duplicateAcceptError.message === "Эта партия уже завершена.", "Повторное одновременное принятие отклоняется после первого завершения");
    assert(white.messages.filter(m => m.type === "game_state" && m.gameId === gameId && typeof m.completedAt === "string").length === 1, "Повторное принятие не создаёт второе завершение партии");
    assert(whiteCompleted.winner === null && blackCompleted.winner === null, "Принятая ничья завершает партию без победителя у обоих участников");
    assert(whiteCompleted.completionReason === "draw_agreed" && blackCompleted.completionReason === "draw_agreed", "Причина завершения draw_agreed передаётся обоим игрокам");
    assert(whiteCompleted.drawOfferBy === null && blackCompleted.drawOfferBy === null, "После принятия предложение очищено у обоих игроков");

    // Повторная сдача в одной партии должна завершить её только один раз.
    white.send({ type: "create_public_request", mode: "blitz", duration: 5 });
    const resignationRequest = await white.waitFor(m => m.type === "public_request_created", "resignation test request");
    const resignationRequestId = resignationRequest.request?.id;
    assert(typeof resignationRequestId === "string", "Партия для проверки повторной сдачи создана");
    black.send({ type: "join_public_request", requestId: resignationRequestId });
    const resignationBlackState = await black.waitFor(m => m.type === "game_state" && m.gameId !== gameId, "resignation game state for black");
    const resignationGameId = resignationBlackState.gameId as string;
    await white.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId, "resignation game state for white");

    white.send({ type: "move", from: { row: 6, col: 4 }, to: { row: 4, col: 4 } });
    await white.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId && m.historyLength === 2, "resignation game white first move");
    black.send({ type: "move", from: { row: 1, col: 4 }, to: { row: 3, col: 4 } });
    await black.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId && m.historyLength === 3, "resignation game black first move");
    white.send({ type: "move", from: { row: 7, col: 6 }, to: { row: 5, col: 5 } });
    await white.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId && m.historyLength === 4, "resignation game white second move");
    black.send({ type: "move", from: { row: 0, col: 1 }, to: { row: 2, col: 2 } });
    await black.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId && m.historyLength === 5, "resignation game black second move");

    white.send({ type: "resign" });
    white.send({ type: "resign" });
    const resignedWhiteState = await white.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId && typeof m.completedAt === "string", "white receives resignation result");
    const repeatedResignError = await white.waitFor(m => m.type === "error" && m.action === "resign", "repeated resignation rejected");
    const resignedBlackState = await black.waitFor(m => m.type === "game_state" && m.gameId === resignationGameId && typeof m.completedAt === "string", "black receives resignation result");
    assert(repeatedResignError.message === "Эта партия уже завершена.", "Повторная сдача отклоняется после первого завершения партии");
    assert(resignedWhiteState.winner === "black" && resignedBlackState.winner === "black", "Повторная сдача не меняет победителя");
    assert(resignedWhiteState.completionReason === "resignation" && resignedBlackState.completionReason === "resignation", "Причина завершения после повторной сдачи остаётся resignation");
    assert(white.messages.filter(m => m.type === "game_state" && m.gameId === resignationGameId && typeof m.completedAt === "string").length === 1, "Повторная сдача не создаёт второе завершение партии");
    console.log("\\nВсе WebSocket-тесты предложений ничьей и повторных команд пройдены.");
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

run().catch(error => { console.error(error); process.exitCode = 1; });
