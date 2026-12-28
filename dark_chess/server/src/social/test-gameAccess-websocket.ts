import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";

type ServerMessage = Record<string, any>;

interface TestClient {
  socket: WebSocket;
  messages: ServerMessage[];
  login: string;
  password: string;
  send(message: Record<string, unknown>): void;
  waitFor(
    predicate: (message: ServerMessage) => boolean,
    description: string,
    timeoutMs?: number
  ): Promise<ServerMessage>;
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

function createClient(url: string): Promise<TestClient> {
  return new Promise((resolveClient, reject) => {
    const socket = new WebSocket(url);
    const messages: ServerMessage[] = [];
    const consumed = new Set<number>();
    const waiters: Array<{
      predicate: (message: ServerMessage) => boolean;
      resolve: (message: ServerMessage) => void;
    }> = [];

    socket.on("message", data => {
      let message: ServerMessage;
      try {
        message = JSON.parse(data.toString()) as ServerMessage;
      } catch {
        return;
      }

      messages.push(message);
      for (let index = 0; index < waiters.length; index++) {
        const waiter = waiters[index];
        if (waiter.predicate(message)) {
          waiters.splice(index, 1);
          waiter.resolve(message);
          break;
        }
      }
    });

    socket.once("open", () => {
      resolveClient({
        socket,
        messages,
        login: "",
        password: "",
        send(message) {
          if (socket.readyState !== WebSocket.OPEN) {
            throw new Error("WebSocket is not open");
          }
          socket.send(JSON.stringify(message));
        },
        waitFor(predicate, description, timeoutMs = 8000) {
          const existingIndex = messages.findIndex(
            (message, index) => !consumed.has(index) && predicate(message)
          );
          if (existingIndex >= 0) {
            consumed.add(existingIndex);
            return Promise.resolve(messages[existingIndex]);
          }

          return new Promise((resolveMessage, rejectMessage) => {
            const waiter = {
              predicate,
              resolve: (message: ServerMessage) => {
                const index = messages.indexOf(message);
                if (index >= 0) consumed.add(index);
                clearTimeout(timer);
                resolveMessage(message);
              }
            };
            const timer = setTimeout(() => {
              const index = waiters.indexOf(waiter);
              if (index >= 0) waiters.splice(index, 1);
              rejectMessage(new Error(
                `Timeout waiting for ${description}. Received: ${JSON.stringify(messages.slice(-8))}`
              ));
            }, timeoutMs);
            waiters.push(waiter);
          });
        }
      });
    });

    socket.once("error", reject);
  });
}

async function registerClient(url: string, login: string): Promise<TestClient> {
  const client = await createClient(url);
  const password = "integration-test-password";
  client.send({
    type: "register",
    login,
    password,
    acceptedTerms: true,
    acceptedPersonalDataConsent: true,
    termsVersion: "1.0",
    privacyPolicyVersion: "1.0",
    personalDataConsentVersion: "1.0"
  });
  await client.waitFor(
    message => message.type === "auth_success",
    `registration of ${login}`
  );
  client.login = login;
  client.password = password;
  return client;
}

async function loginClient(
  url: string,
  login: string,
  password: string
): Promise<TestClient> {
  const client = await createClient(url);
  client.send({ type: "login", login, password });
  await client.waitFor(
    message => message.type === "auth_success",
    `re-login of ${login}`
  );
  client.login = login;
  client.password = password;
  return client;
}

async function closeClient(client: TestClient | null): Promise<void> {
  if (!client) return;
  if (client.socket.readyState === WebSocket.CLOSED) return;
  await new Promise<void>(resolveClose => {
    const timer = setTimeout(() => {
      client.socket.terminate();
      resolveClose();
    }, 1000);
    client.socket.once("close", () => {
      clearTimeout(timer);
      resolveClose();
    });
    client.socket.close();
  });
}

async function waitForServer(
  child: ChildProcessWithoutNullStreams
): Promise<void> {
  await new Promise<void>((resolveReady, rejectReady) => {
    let output = "";
    const timer = setTimeout(() => {
      rejectReady(new Error(
        `Server startup timed out. stdout/stderr: ${output}`
      ));
    }, 15000);

    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.includes("Шахматный сервер запущен")) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    child.stderr.on("data", chunk => {
      output += chunk.toString();
    });
    child.once("error", error => {
      clearTimeout(timer);
      rejectReady(error);
    });
    child.once("exit", code => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        rejectReady(new Error(
          `Server exited with code ${code}. Output: ${output}`
        ));
      }
    });
  });
}

async function run(): Promise<void> {
  const projectDirectory = process.cwd();
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-ws-access-"));
  const serverPath = resolve(projectDirectory, "server.ts");
  const tsxCliPath = resolve(
    projectDirectory,
    "node_modules/tsx/dist/cli.mjs"
  );

  let child: ChildProcessWithoutNullStreams | null = null;
  let white: TestClient | null = null;
  let black: TestClient | null = null;
  let spectator: TestClient | null = null;
  let duplicateWhiteSession: TestClient | null = null;
  let earlyWhite: TestClient | null = null;
  let earlyBlack: TestClient | null = null;
  let legacyClient: TestClient | null = null;

  try {
    const server = spawn(
      process.execPath,
      [tsxCliPath, serverPath],
      {
        cwd: testDirectory,
        env: {
          ...process.env,
          DARK_CHESS_HEARTBEAT_INTERVAL_MS: "60000"
        },
        stdio: ["pipe", "pipe", "pipe"]
      }
    );
    child = server;

    await waitForServer(server);
    const url = "ws://127.0.0.1:3000";
    const suffix = randomUUID().replace(/-/g, "").slice(0, 8);

    // Existing accounts created before consent tracking must explicitly renew consent.
    const legacyRegistration = await registerClient(url, `legacy${suffix}`);
    const legacyLogin = legacyRegistration.login;
    const legacyPassword = legacyRegistration.password;
    await closeClient(legacyRegistration);
    const accountsPath = join(testDirectory, "data", "accounts.json");
    const accountsBeforeRenewal = JSON.parse(await readFile(accountsPath, "utf8"));
    const legacyAccount = accountsBeforeRenewal.find((account: ServerMessage) => account.login === legacyLogin);
    assert(!!legacyAccount, "Legacy account fixture exists in persistent storage");
    delete legacyAccount.consent;
    await writeFile(accountsPath, JSON.stringify(accountsBeforeRenewal), "utf8");

    legacyClient = await createClient(url);
    legacyClient.send({ type: "login", login: legacyLogin, password: legacyPassword });
    const consentPrompt = await legacyClient.waitFor(
      message => message.type === "consent_required",
      "legacy account consent renewal prompt"
    );
    assert(
      consentPrompt.termsVersion === "1.0" &&
        consentPrompt.privacyPolicyVersion === "1.0" &&
        consentPrompt.personalDataConsentVersion === "1.0",
      "Legacy login is gated until all current document versions are accepted"
    );
    legacyClient.send({
      type: "accept_documents",
      acceptedTerms: true,
      acceptedPersonalDataConsent: true,
      termsVersion: "1.0",
      privacyPolicyVersion: "1.0",
      personalDataConsentVersion: "1.0"
    });
    await legacyClient.waitFor(
      message => message.type === "auth_success",
      "legacy account login after explicit consent renewal"
    );
    const accountsAfterRenewal = JSON.parse(await readFile(accountsPath, "utf8"));
    const renewedLegacyAccount = accountsAfterRenewal.find((account: ServerMessage) => account.login === legacyLogin);
    assert(
      renewedLegacyAccount?.consent?.termsVersion === "1.0" &&
        renewedLegacyAccount?.consent?.personalDataConsentVersion === "1.0" &&
        typeof renewedLegacyAccount?.consent?.termsAcceptedAt === "string" &&
        typeof renewedLegacyAccount?.consent?.personalDataConsentAcceptedAt === "string",
      "Server records current versions and separate timestamps for the legacy account"
    );
    await closeClient(legacyClient);
    legacyClient = null;

    white = await registerClient(url, `w${suffix}`);
    black = await registerClient(url, `b${suffix}`);
    spectator = await registerClient(url, `s${suffix}`);

    white.send({ type: "create_public_request", mode: "blitz", duration: 5 });
    const requestMessage = await white.waitFor(
      message => message.type === "public_request_created",
      "public request creation"
    );
    const requestId = requestMessage.request?.id;
    assert(typeof requestId === "string", "Открытая заявка создана через WebSocket");
    const spectatorMessagesBeforeJoin = spectator.messages.length;

    black.send({ type: "join_public_request", requestId });
    const blackInitialState = await black.waitFor(
      message => message.type === "game_state" && typeof message.gameId === "string",
      "joining player game state"
    );
    const gameId = blackInitialState.gameId as string;
    await white.waitFor(
      message => message.type === "game_state" && message.gameId === gameId,
      "request owner's initial game state"
    );
    assert(!!gameId, "Два авторизованных игрока подключились к одной партии");

    // Второе устройство входит в тот же аккаунт во время активной партии.
    duplicateWhiteSession = await loginClient(url, white.login, white.password);
    const secondDeviceState = await duplicateWhiteSession.waitFor(
      message => message.type === "game_state" && message.gameId === gameId,
      "second device receives the existing active game"
    );
    assert(
      secondDeviceState.color === "white",
      "Второе устройство подключается к уже активной партии того же аккаунта"
    );

    // Посторонний аккаунт пытается отправить ход в активную партию,
    // указав её gameId напрямую. Сервер не должен доверять этому полю.
    spectator.send({
      type: "move",
      gameId,
      from: { row: 6, col: 4 },
      to: { row: 4, col: 4 }
    });
    const foreignMoveDenied = await spectator.waitFor(
      message => message.type === "error" &&
        message.message === "Выберите партию или дождитесь приглашения.",
      "outsider move attempt against another active game"
    );
    assert(
      foreignMoveDenied.type === "error",
      "Посторонний игрок не может сделать ход в чужой активной партии по gameId"
    );

    black.send({ type: "get_history" });
    const historyAfterForeignMove = await black.waitFor(
      message => message.type === "game_history" && message.gameId === gameId,
      "game history remains unchanged after outsider move attempt"
    );
    assert(
      Array.isArray(historyAfterForeignMove.entries) &&
        historyAfterForeignMove.entries.length === 1,
      "Попытка постороннего игрока не изменила историю чужой партии"
    );

    const liveTables = await spectator.waitFor(
      message => message.type === "game_tables" &&
        spectator!.messages.indexOf(message) >= spectatorMessagesBeforeJoin &&
        Array.isArray(message.allGames),
      "game table refresh for an already connected spectator"
    );
    assert(
      Array.isArray(liveTables.myGames) && liveTables.myGames.length === 0,
      "Зритель получает обновление таблицы, не получая приватный список партий участников"
    );

    white.send({
      type: "move",
      from: { row: 6, col: 3 },
      to: { row: 4, col: 3 }
    });
    const whiteAfterFirstMove = await white.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength >= 2,
      "first regular move"
    );
    assert(
      whiteAfterFirstMove.isActive === false,
      "После хода только одного игрока игровые часы ещё не запущены"
    );

    const secondDeviceAfterMove = await duplicateWhiteSession!.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength >= 2,
      "second device receives live game state updates"
    );
    assert(
      secondDeviceAfterMove.historyLength === whiteAfterFirstMove.historyLength,
      "Состояние партии синхронизируется между двумя устройствами аккаунта"
    );

    // Закрываем только второе устройство: первая сессия и её партия остаются онлайн.
    await closeClient(duplicateWhiteSession);
    duplicateWhiteSession = null;
    assert(
      white.socket.readyState === WebSocket.OPEN,
      "Отключение второго устройства не разрывает первое соединение аккаунта"
    );

    // Белые планируют ход конём во время очереди чёрных.
    white.send({
      type: "set_premove",
      from: { row: 7, col: 6 },
      to: { row: 5, col: 5 }
    });
    await white.waitFor(
      message => message.type === "premove_set" && message.gameId === gameId,
      "server accepts premove while opponent has the turn"
    );
    assert(true, "Сервер принимает запланированный ход во время очереди соперника");

    black.send({
      type: "move",
      from: { row: 1, col: 4 },
      to: { row: 3, col: 4 }
    });
    const blackAfterPremove = await black.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength >= 4,
      "opponent move followed by automatic premove"
    );
    const whitePremoveResult = await white.waitFor(
      message => message.type === "premove_executed" && message.gameId === gameId,
      "server automatically executes legal premove"
    );
    const whiteAfterPremove = await white.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength >= 4 &&
        message.currentTurn === "black",
      "white receives board state after automatic premove"
    );
    assert(
      whiteAfterPremove.board?.[5]?.[5]?.type === "knight" &&
        whiteAfterPremove.board?.[5]?.[5]?.color === "white",
      "После автоматического хода конь белых находится на f3 в состоянии сервера"
    );
    assert(
      whiteAfterPremove.currentTurn === "black",
      "Белый клиент получает очередь чёрных после автоматического premove"
    );
    assert(
      Number(blackAfterPremove.historyLength) >= 4 &&
        whitePremoveResult.gameId === gameId,
      "Чёрный клиент получает историю после автоматического premove"
    );
    assert(
      Number(whiteAfterPremove.historyLength) === 4 &&
        whiteAfterPremove.isActive === true &&
        whiteAfterPremove.clock?.isRunning === true,
      "Игровые часы запускаются после первого хода каждого игрока, даже если следующий ход выполнился автоматически"
    );

    black.send({
      type: "move",
      from: { row: 0, col: 1 },
      to: { row: 2, col: 2 }
    });
    const activatedState = await black.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength > whiteAfterPremove.historyLength,
      "fourth move after clocks have already started"
    );
    assert(
      activatedState.isActive === true,
      "Партия уже активна после первого хода каждого участника"
    );

    // Чёрные планируют d7-d5. Белая пешка с d4 может занять d5
    // следующим ходом, после чего сервер обязан отменить план чёрных.
    black.send({
      type: "set_premove",
      from: { row: 1, col: 3 },
      to: { row: 3, col: 3 }
    });
    await black.waitFor(
      message => message.type === "premove_set" && message.gameId === gameId,
      "server accepts black pawn premove"
    );

    white.send({
      type: "move",
      from: { row: 4, col: 3 },
      to: { row: 3, col: 3 }
    });
    const whiteAfterBlockingMove = await white.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength >= 6 &&
        message.currentTurn === "black",
      "white pawn occupies the planned destination"
    );
    const blackPremoveCancellation = await black.waitFor(
      message => message.type === "premove_cancelled" &&
        message.gameId === gameId,
      "server cancels premove invalidated by opponent move"
    );
    assert(
      whiteAfterBlockingMove.board?.[3]?.[3]?.type === "pawn" &&
        whiteAfterBlockingMove.board?.[3]?.[3]?.color === "white",
      "После хода белая пешка занимает клетку d5"
    );
    assert(
      blackPremoveCancellation.reason ===
        "Запланированный ход больше невозможен.",
      "Сервер сообщает чёрным об отмене ставшего невозможным premove"
    );

    // Чёрные отправляют ход и сразу теряют соединение, не дожидаясь
    // подтверждения. Ход должен завершиться на сервере и сохраниться.
    const blackLogin = black!.login;
    const blackPassword = black!.password;
    black.send({
      type: "move",
      from: { row: 1, col: 0 },
      to: { row: 2, col: 0 }
    });
    await closeClient(black);
    const stateAfterInterruptedMove = await white.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength === 7 &&
        message.currentTurn === "white",
      "move is committed after sender disconnects before acknowledgement"
    );
    assert(
      stateAfterInterruptedMove.historyLength === 7 &&
        stateAfterInterruptedMove.currentTurn === "white",
      "Ход, отправленный перед обрывом соединения, сохранён на сервере"
    );
    black = await loginClient(url, blackLogin, blackPassword);
    const blackRestoredAfterMove = await black.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength === 7,
      "black receives committed move after reconnect"
    );
    assert(
      blackRestoredAfterMove.currentTurn === "white" &&
        blackRestoredAfterMove.board?.[2]?.[0]?.type === "pawn" &&
        blackRestoredAfterMove.board?.[2]?.[0]?.color === "black",
      "После переподключения отправитель получает сохранённый ход и актуальную очередь"
    );

    // Имитируем отдельный обрыв соединения белого игрока в активной партии.
    // Состояние партии должно сохраниться, а чёрный игрок получает статус.
    const whiteLogin = white!.login;
    const whitePassword = white!.password;
    await closeClient(white);
    await black.waitFor(
      message => message.type === "opponent_connection" &&
        message.gameId === gameId &&
        message.status === "disconnected",
      "opponent disconnect notification during active game"
    );
    assert(
      true,
      "Отключение участника не завершает и не удаляет активную партию"
    );

    white = await loginClient(url, whiteLogin, whitePassword);
    const reconnectedState = await white.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        message.historyLength >= 6,
      "restored game state after participant reconnect"
    );
    await black.waitFor(
      message => message.type === "opponent_connection" &&
        message.gameId === gameId &&
        message.status === "connected",
      "opponent reconnect notification"
    );
    assert(
      reconnectedState.isActive === true &&
        reconnectedState.currentTurn === "white",
      "После повторного входа белый игрок получает ту же активную партию и актуальную очередь"
    );

    assert(
      reconnectedState.clock?.isRunning === true &&
        reconnectedState.clock?.currentTurn === "white" &&
        Number(reconnectedState.clock?.whiteTimeRemainingMs) > 0,
      "После переподключения сервер передаёт работающие часы без сброса партии"
    );

    black.send({ type: "resign" });
    await black.waitFor(
      message => message.type === "game_state" &&
        message.gameId === gameId &&
        typeof message.completedAt === "string",
      "completed game state after resignation"
    );
    assert(true, "Партия завершена штатным серверным действием");

    // Проверяем сквозной результат: архив и рейтинг обоих участников.
    white.send({ type: "get_profile", userId: white!.messages.find(
      message => message.type === "auth_success"
    )?.userId });
    const whiteCompletedProfile = await white.waitFor(
      message => message.type === "public_profile" &&
        message.profile?.userId === white!.messages.find(
          item => item.type === "auth_success"
        )?.userId,
      "winner profile with completed game statistics"
    );
    black.send({ type: "get_profile", userId: black!.messages.find(
      message => message.type === "auth_success"
    )?.userId });
    const blackCompletedProfile = await black.waitFor(
      message => message.type === "public_profile" &&
        message.profile?.userId === black!.messages.find(
          item => item.type === "auth_success"
        )?.userId,
      "loser profile with completed game statistics"
    );
    const whiteGameRecords = whiteCompletedProfile.games?.filter(
      (game: ServerMessage) => game.id === gameId
    ) ?? [];
    const blackGameRecords = blackCompletedProfile.games?.filter(
      (game: ServerMessage) => game.id === gameId
    ) ?? [];
    const whiteRatingRecords = whiteCompletedProfile.statistics?.ratingHistory?.filter(
      (entry: ServerMessage) => entry.gameId === gameId
    ) ?? [];
    const blackRatingRecords = blackCompletedProfile.statistics?.ratingHistory?.filter(
      (entry: ServerMessage) => entry.gameId === gameId
    ) ?? [];
    assert(
      whiteGameRecords.length === 1 && blackGameRecords.length === 1,
      "Завершённая партия присутствует в архиве обоих участников ровно один раз"
    );
    assert(
      whiteCompletedProfile.statistics?.blitz?.played === 1 &&
      whiteCompletedProfile.statistics?.blitz?.wins === 1 &&
      blackCompletedProfile.statistics?.blitz?.played === 1 &&
      blackCompletedProfile.statistics?.blitz?.losses === 1,
      "Результат партии отражён в статистике победителя и проигравшего"
    );
    assert(
      whiteRatingRecords.length === 1 &&
      blackRatingRecords.length === 1,
      "Рейтинг обоих игроков изменён ровно один раз для этой партии"
    );

    // Повторное чтение профиля не должно создавать новые записи результата.
    white.send({ type: "get_profile", userId: whiteCompletedProfile.profile.userId });
    const whiteProfileReadAgain = await white.waitFor(
      message => message.type === "public_profile" &&
        message.profile?.userId === whiteCompletedProfile.profile.userId,
      "repeat winner profile read"
    );
    assert(
      whiteProfileReadAgain.statistics?.blitz?.played === 1 &&
      whiteProfileReadAgain.statistics?.ratingHistory?.filter(
        (entry: ServerMessage) => entry.gameId === gameId
      ).length === 1,
      "Повторное получение профиля не удваивает статистику или рейтинг"
    );

    spectator.send({ type: "select_game", gameId });
    const spectatorState = await spectator.waitFor(
      message => message.type === "game_state" && message.gameId === gameId,
      "spectator read-only completed game state"
    );
    assert(
      spectatorState.color === null && spectatorState.readOnly === true,
      "Посторонний авторизованный игрок открывает завершённую партию только для просмотра"
    );
    assert(
      Array.isArray(spectatorState.visible) &&
      spectatorState.visible.length === 8 &&
      spectatorState.visible.every((row: unknown) =>
        Array.isArray(row) && row.length === 8 && row.every(cell => cell === true)
      ),
      "Зрителю передаётся полная видимость доски без тумана войны"
    );

    spectator.send({ type: "get_game_tables" });
    const tables = await spectator.waitFor(
      message => message.type === "game_tables" &&
        Array.isArray(message.allGames) &&
        message.allGames.some((row: ServerMessage) =>
          row.gameId === gameId &&
          row.status === "Завершена" &&
          row.result === "1–0"
        ),
      "completed game appears in all games table"
    );
    assert(
      tables.allGames.some((row: ServerMessage) =>
        row.gameId === gameId && row.result === "1–0"
      ),
      "Таблица завершённых партий использует нейтральную запись результата 1–0"
    );

    spectator.send({ type: "get_history" });
    const history = await spectator.waitFor(
      message => message.type === "game_history" && message.gameId === gameId,
      "spectator completed game history"
    );
    assert(
      Array.isArray(history.entries) &&
      history.entries.length >= 5 &&
      history.entries.slice(1).every((entry: ServerMessage) =>
        entry.move === null ||
        (entry.move.from && entry.move.to)
      ),
      "Зритель получает полную историю с координатами ходов"
    );

    await new Promise(resolveDelay => setTimeout(resolveDelay, 150));
    assert(
      !spectator.messages.some(message =>
        message.type === "game_chat" && message.gameId === gameId
      ),
      "При открытии партии зритель не получает историю чата"
    );

    spectator.send({ type: "get_game_chat", gameId });
    const readDenied = await spectator.waitFor(
      message => message.type === "error" &&
        message.message === "Чат этой партии вам недоступен.",
      "spectator get_game_chat denial"
    );
    assert(
      readDenied.message === "Чат этой партии вам недоступен.",
      "Сервер запрещает зрителю читать чат завершённой партии"
    );

    spectator.send({
      type: "send_game_chat",
      gameId,
      text: "Сообщение постороннего зрителя"
    });
    await spectator.waitFor(
      message => message.type === "error" &&
        message.message === "Чат этой партии вам недоступен.",
      "spectator send_game_chat denial"
    );
    assert(
      !spectator.messages.some(message =>
        message.type === "game_chat" &&
        message.messages?.some((item: ServerMessage) =>
          item.text === "Сообщение постороннего зрителя"
        )
      ),
      "Сообщение зрителя не попадает в чат"
    );

    white.send({ type: "select_game", gameId });
    await white.waitFor(
      message => message.type === "game_state" && message.gameId === gameId,
      "participant re-opening completed game"
    );
    await white.waitFor(
      message => message.type === "game_chat" && message.gameId === gameId,
      "participant chat history"
    );
    white.send({
      type: "send_game_chat",
      gameId,
      text: "Проверка чата участником"
    });
    await white.waitFor(
      message => message.type === "game_chat" &&
        message.gameId === gameId &&
        message.messages?.some((item: ServerMessage) =>
          item.text === "Проверка чата участником"
        ),
      "participant chat message broadcast"
    );
    const blackUnreadPush = await black.waitFor(
      message => message.type === "game_chat" &&
        message.gameId === gameId &&
        message.messages?.some((item: ServerMessage) =>
          item.text === "Проверка чата участником"
        ),
      "opponent receives a live chat update"
    );
    assert(
      blackUnreadPush.unreadCount === 1,
      "У второго участника появляется одно непрочитанное сообщение"
    );

    const beforeUnreadTables = black.messages.length;
    black.send({ type: "get_game_tables" });
    const tablesWithUnread = await black.waitFor(
      message => black!.messages.indexOf(message) >= beforeUnreadTables &&
        message.type === "game_tables" &&
        message.myGames?.some((game: ServerMessage) =>
          game.gameId === gameId && game.chatUnreadCount === 1
        ),
      "game table with chat unread count"
    );
    const unreadGameRow = tablesWithUnread.myGames.find(
      (game: ServerMessage) => game.gameId === gameId
    );
    assert(
      unreadGameRow?.chatUnreadCount === 1,
      "Счётчик непрочитанного сохраняется в списке партий после обновления"
    );

    black.send({ type: "get_game_chat", gameId });
    const blackReadChat = await black.waitFor(
      message => message.type === "game_chat" &&
        message.gameId === gameId &&
        message.unreadCount === 0,
      "opponent marks game chat as read"
    );
    assert(
      blackReadChat.unreadCount === 0,
      "Открытие чата обнуляет непрочитанное только у прочитавшего игрока"
    );

    const beforeReadTables = black.messages.length;
    black.send({ type: "get_game_tables" });
    const tablesAfterRead = await black.waitFor(
      message => black!.messages.indexOf(message) >= beforeReadTables &&
        message.type === "game_tables" &&
        message.myGames?.some((game: ServerMessage) =>
          game.gameId === gameId && game.chatUnreadCount === 0
        ),
      "game table after reading chat"
    );
    const readGameRow = tablesAfterRead.myGames.find(
      (game: ServerMessage) => game.gameId === gameId
    );
    assert(
      readGameRow?.chatUnreadCount === 0,
      "Список партий показывает нулевой счётчик после прочтения чата"
    );

    assert(
      true,
      "Участник завершённой партии может читать и отправлять сообщения в чат"
    );

    earlyWhite = await registerClient(url, `ew${suffix}`);
    earlyBlack = await registerClient(url, `eb${suffix}`);

    earlyWhite.send({
      type: "create_public_request",
      mode: "blitz",
      duration: 5
    });
    const earlyRequest = await earlyWhite.waitFor(
      message => message.type === "public_request_created",
      "early resignation request creation"
    );
    earlyBlack.send({
      type: "join_public_request",
      requestId: earlyRequest.request?.id
    });
    const earlyBlackState = await earlyBlack.waitFor(
      message => message.type === "game_state" &&
        typeof message.gameId === "string",
      "early resignation joining player state"
    );
    const earlyGameId = earlyBlackState.gameId as string;
    await earlyWhite.waitFor(
      message => message.type === "game_state" &&
        message.gameId === earlyGameId,
      "early resignation request owner state"
    );

    earlyWhite.send({
      type: "move",
      from: { row: 6, col: 4 },
      to: { row: 4, col: 4 }
    });
    await earlyWhite.waitFor(
      message => message.type === "game_state" &&
        message.gameId === earlyGameId &&
        message.historyLength >= 2,
      "first move before early resignation"
    );
    earlyBlack.send({
      type: "move",
      from: { row: 1, col: 4 },
      to: { row: 3, col: 4 }
    });
    const earlyActiveState = await earlyBlack.waitFor(
      message => message.type === "game_state" &&
        message.gameId === earlyGameId &&
        message.historyLength >= 3,
      "first move by each player before early resignation"
    );
    assert(
      earlyActiveState.isActive === true &&
        earlyActiveState.clock?.isRunning === true,
      "Часы уже запущены после первого хода каждого игрока"
    );

    earlyWhite.send({ type: "resign", gameId: earlyGameId });
    const earlyWhiteDiscard = await earlyWhite.waitFor(
      message => message.type === "game_discarded" &&
        message.gameId === earlyGameId,
      "early resignation discard notification to resigning player"
    );
    const earlyBlackDiscard = await earlyBlack.waitFor(
      message => message.type === "game_discarded" &&
        message.gameId === earlyGameId,
      "early resignation discard notification to opponent"
    );
    assert(
      earlyWhiteDiscard.message === earlyBlackDiscard.message,
      "До двух ходов каждым игроком сдача удаляет партию у обоих участников"
    );

    earlyWhite.send({ type: "select_game", gameId: earlyGameId });
    const discardedGameLookup = await earlyWhite.waitFor(
      message => message.type === "error" &&
        message.message === "Партия не найдена или недоступна для просмотра.",
      "participant cannot reopen discarded early-resignation game"
    );
    assert(
      discardedGameLookup.type === "error",
      "Несостоявшаяся партия не сохраняется в истории и недоступна зрителям"
    );

    console.log("\nВсе WebSocket integration tests доступа, сдачи и чата пройдены.");
  } finally {
    await closeClient(earlyBlack);
    await closeClient(legacyClient);
    await closeClient(duplicateWhiteSession);
    await closeClient(earlyWhite);
    await closeClient(spectator);
    await closeClient(black);
    await closeClient(white);

    if (child && child.exitCode === null) {
      await new Promise<void>(resolveExit => {
        const timer = setTimeout(() => {
          child?.kill("SIGKILL");
          resolveExit();
        }, 3000);
        child!.once("exit", () => {
          clearTimeout(timer);
          resolveExit();
        });
        child!.kill("SIGTERM");
      });
    }

    await rm(testDirectory, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
