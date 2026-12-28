import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";

type ServerMessage = {
  type?: string;
  message?: string;
};

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }

  console.log(`${condition ? "PASS" : "FAIL"}: ${message}`);
}

function waitForServer(
  child: ChildProcess,
  url: string,
  timeoutMs = 15000
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    let finished = false;

    const timeout = setTimeout(() => {
      if (finished) return;
      finished = true;
      reject(new Error("Истекло время ожидания запуска сервера."));
    }, timeoutMs);

    const tryConnect = () => {
      if (finished) return;

      if (child.exitCode !== null) {
        finished = true;
        clearTimeout(timeout);
        reject(new Error("Тестовый сервер завершился до запуска."));
        return;
      }

      const socket = new WebSocket(url);
      let attemptFinished = false;

      const finishAttempt = (connected: boolean) => {
        if (attemptFinished || finished) return;
        attemptFinished = true;
        socket.removeAllListeners();

        if (socket.readyState === WebSocket.OPEN) {
          socket.close();
        }

        if (connected) {
          finished = true;
          clearTimeout(timeout);
          resolvePromise();
          return;
        }

        setTimeout(tryConnect, 200);
      };

      socket.once("open", () => finishAttempt(true));
      socket.once("error", () => finishAttempt(false));
    };

    tryConnect();

    child.once("exit", () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      reject(new Error("Тестовый сервер завершился до запуска."));
    });
  });
}

function waitForLog(
  lines: string[],
  expected: string,
  timeoutMs = 10000
): Promise<void> {
  if (lines.some(line => line.includes(expected))) {
    return Promise.resolve();
  }

  return new Promise((resolvePromise, reject) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (lines.some(line => line.includes(expected))) {
        clearInterval(timer);
        resolvePromise();
      } else if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Не дождались сообщения сервера: ${expected}`));
      }
    }, 50);
  });
}

function connectAndWaitForAuthRequired(url: string): Promise<WebSocket> {
  return new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => {
      socket.terminate();
      reject(new Error("Не получено сообщение auth_required."));
    }, 10000);

    socket.on("message", raw => {
      let message: ServerMessage;

      try {
        message = JSON.parse(raw.toString()) as ServerMessage;
      } catch {
        return;
      }

      if (message.type === "auth_required") {
        clearTimeout(timeout);
        resolvePromise(socket);
      }
    });

    socket.once("error", error => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

function authenticate(
  socket: WebSocket,
  token: string,
  timeoutMs = 5000
): Promise<ServerMessage> {
  return new Promise((resolvePromise, reject) => {
    const timeout = setTimeout(() => {
      socket.terminate();
      reject(new Error("Не получен результат авторизации."));
    }, timeoutMs);

    const onMessage = (raw: Buffer) => {
      let message: ServerMessage;

      try {
        message = JSON.parse(raw.toString()) as ServerMessage;
      } catch {
        return;
      }

      if (message.type === "auth_success" || message.type === "error" || message.type === "consent_required") {
        clearTimeout(timeout);
        socket.off("message", onMessage);
        resolvePromise(message);
      }
    };

    socket.on("message", onMessage);
    socket.send(JSON.stringify({ type: "authenticate", token }));
  });
}

async function ensurePortIsFree(port: number): Promise<void> {
  const probe = createServer();

  await new Promise<void>((resolvePromise, reject) => {
    probe.once("error", error => reject(
      new Error(
        `Порт ${port} уже занят. Останови другой сервер и повтори тест. (${error.message})`
      )
    ));

    probe.listen(port, "127.0.0.1", () => {
      probe.close(error => {
        if (error) reject(error);
        else resolvePromise();
      });
    });
  });
}

async function runTest(): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const serverFile = join(projectRoot, "server.ts");
  const tsxCli = join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");

  if (!existsSync(serverFile) || !existsSync(tsxCli)) {
    throw new Error(
      "Запусти тест из корня проекта dark_chess, где находятся server.ts и node_modules."
    );
  }

  const originalDataDirectory = process.env.DARK_CHESS_DATA_DIR;
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-auth-reconnect-"));
  const dataDirectory = join(testDirectory, "data");
  const url = "ws://127.0.0.1:3000";

  await ensurePortIsFree(3000);

  let child: ChildProcess | null = null;
  let firstSocket: WebSocket | null = null;
  let secondSocket: WebSocket | null = null;
  const serverLines: string[] = [];

  try {
    process.env.DARK_CHESS_DATA_DIR = dataDirectory;

    const { registerAccount } = await import("./accounts");
    const { createSession } = await import("./sessions");

 const login = `reconnect_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const password = "TestPassword_2026";

    const registration = await registerAccount(login, password, {
      acceptedTerms: true,
      acceptedPersonalDataConsent: true,
      termsVersion: "1.0",
      privacyPolicyVersion: "1.0",
      personalDataConsentVersion: "1.0"
    });
    assert(registration.success && !!registration.account, "Тестовый аккаунт создан");

    const account = registration.account!;
    const token = await createSession(account.id);

    // Simulate a pre-existing account whose old record has no standalone consent.
    const accountsPath = join(dataDirectory, "accounts.json");
    const storedAccounts = JSON.parse(await readFile(accountsPath, "utf8"));
    const storedAccount = storedAccounts.find((item: Record<string, any>) => item.id === account.id);
    assert(!!storedAccount, "Legacy account exists in test storage");
    delete storedAccount.consent;
    await writeFile(accountsPath, JSON.stringify(storedAccounts), "utf8");


    child = spawn(
      process.execPath,
      [tsxCli, serverFile],
      {
        cwd: testDirectory,
        env: {
          ...process.env,
          DARK_CHESS_DATA_DIR: dataDirectory
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    const collectServerOutput = (data: Buffer) => {
      const lines = data.toString().split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        serverLines.push(line);
        console.log(`[server] ${line}`);
      }
    };

    child.stdout?.on("data", collectServerOutput);
    child.stderr?.on("data", collectServerOutput);

    await waitForServer(child, url);

    firstSocket = await connectAndWaitForAuthRequired(url);
    const firstResult = await authenticate(firstSocket, token);

    assert(
      firstResult.type === "consent_required",
      "Сохранённая сессия старого аккаунта требует отдельного согласия"
    );
    firstSocket.send(JSON.stringify({
      type: "accept_documents",
      acceptedTerms: true,
      acceptedPersonalDataConsent: true,
      termsVersion: "1.0",
      privacyPolicyVersion: "1.0",
      personalDataConsentVersion: "1.0"
    }));
    const acceptedLegacySession = await new Promise<ServerMessage>((resolvePromise, reject) => {
      const timeout = setTimeout(() => reject(new Error("Не получен auth_success после принятия документов.")), 5000);
      const onMessage = (raw: Buffer) => {
        let message: ServerMessage;
        try { message = JSON.parse(raw.toString()) as ServerMessage; } catch { return; }
        if (message.type !== "auth_success" && message.type !== "error") return;
        clearTimeout(timeout);
        firstSocket!.off("message", onMessage);
        resolvePromise(message);
      };
      firstSocket!.on("message", onMessage);
    });
    assert(
      acceptedLegacySession.type === "auth_success",
      "Старая сохранённая сессия продолжает работу только после явного принятия документов"
    );

    // Имитируем внезапный обрыв сети, а не штатное закрытие WebSocket.
    firstSocket.terminate();

    await waitForLog(
      serverLines,
      "Все устройства пользователя отключились."
    );

    assert(
      serverLines.some(line => line.includes("Все устройства пользователя отключились.")),
      "Сервер обнаружил внезапное отключение первого соединения"
    );

    // Повторяем вход, если первая попытка попадёт в короткий промежуток
    // между событием close и завершением очистки старого подключения.
    const deadline = Date.now() + 10000;
    let reconnected = false;
    let lastResult: ServerMessage | null = null;

    while (Date.now() < deadline && !reconnected) {
      secondSocket = await connectAndWaitForAuthRequired(url);
      lastResult = await authenticate(secondSocket, token);

      if (lastResult.type === "auth_success") {
        reconnected = true;
      } else {
        secondSocket.terminate();
        secondSocket = null;
        await new Promise(resolvePromise => setTimeout(resolvePromise, 150));
      }
    }

    assert(
      reconnected,
      `После отключения аккаунт может войти повторно${
        lastResult?.message ? ` (последний ответ: ${lastResult.message})` : ""
      }`
    );

    console.log("\nТест повторной авторизации после внезапного отключения пройден.");
  } finally {
    if (originalDataDirectory === undefined) {
      delete process.env.DARK_CHESS_DATA_DIR;
    } else {
      process.env.DARK_CHESS_DATA_DIR = originalDataDirectory;
    }

    for (const socket of [firstSocket, secondSocket]) {
      if (
        socket &&
        socket.readyState !== WebSocket.CLOSED &&
        socket.readyState !== WebSocket.CLOSING
      ) {
        socket.terminate();
      }
    }

    if (child && child.exitCode === null) {
      child.kill();
      await new Promise<void>(resolvePromise => {
        const timeout = setTimeout(resolvePromise, 3000);
        child!.once("exit", () => {
          clearTimeout(timeout);
          resolvePromise();
        });
      });
    }

    await rm(testDirectory, { recursive: true, force: true });
  }
}

runTest().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
