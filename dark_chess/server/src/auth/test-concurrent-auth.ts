import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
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

  console.log(`PASS: ${message}`);
}

function waitForServer(
  child: ChildProcess,
  url: string,
  timeoutMs = 15000
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const startedAt = Date.now();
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

        if (Date.now() - startedAt >= timeoutMs) {
          finished = true;
          clearTimeout(timeout);
          reject(new Error("Тестовый сервер не начал принимать подключения."));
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

function connectAndWaitForAuthRequired(url: string): Promise<WebSocket> {
  return new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => {
      socket.close();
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

function waitForAuthResult(
  socket: WebSocket,
  timeoutMs = 10000
): Promise<ServerMessage> {
  return new Promise((resolvePromise, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Не получен результат авторизации."));
    }, timeoutMs);

    const onMessage = (raw: Buffer) => {
      let message: ServerMessage;

      try {
        message = JSON.parse(raw.toString()) as ServerMessage;
      } catch {
        return;
      }

      if (message.type === "auth_success" || message.type === "error") {
        clearTimeout(timeout);
        socket.off("message", onMessage);
        resolvePromise(message);
      }
    };

    socket.on("message", onMessage);
  });
}

async function ensurePortIsFree(port: number): Promise<void> {
  const probe = createServer();

  await new Promise<void>((resolvePromise, reject) => {
    probe.once("error", error => reject(
      new Error(`Порт ${port} уже занят. Останови другой сервер и повтори тест. (${error.message})`)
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
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-auth-race-"));
  const dataDirectory = join(testDirectory, "data");
  const url = "ws://127.0.0.1:3000";

  await ensurePortIsFree(3000);

  let child: ChildProcess | null = null;
  let firstSocket: WebSocket | null = null;
  let secondSocket: WebSocket | null = null;

  try {
    // Создаём отдельный тестовый аккаунт и сессию в изолированной папке.
    process.env.DARK_CHESS_DATA_DIR = dataDirectory;

    const { registerAccount } = await import("./accounts");
    const { createSession } = await import("./sessions");

    const login = `race_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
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


    // Сервер запускается отдельным процессом с временной рабочей папкой.
    // Поэтому accounts/sessions/profiles и игровые JSON не затрагивают проектные данные.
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

    child.stdout?.on("data", data => {
      const line = data.toString().trim();
      if (line) console.log(`[server] ${line}`);
    });

    child.stderr?.on("data", data => {
      const line = data.toString().trim();
      if (line) console.error(`[server] ${line}`);
    });

    await waitForServer(child, url);

    const [socket1, socket2] = await Promise.all([
      connectAndWaitForAuthRequired(url),
      connectAndWaitForAuthRequired(url)
    ]);

    firstSocket = socket1;
    secondSocket = socket2;

    // Обе попытки отправляются практически одновременно с одним токеном.
    const result1Promise = waitForAuthResult(socket1);
    const result2Promise = waitForAuthResult(socket2);

    const authRequest = JSON.stringify({
      type: "authenticate",
      token
    });

    socket1.send(authRequest);
    socket2.send(authRequest);

    const [result1, result2] = await Promise.all([
      result1Promise,
      result2Promise
    ]);

    const results = [result1, result2];
    const successCount = results.filter(
      result => result.type === "auth_success"
    ).length;

    assert(
      successCount === 2,
      "Оба одновременных подключения одного аккаунта получают auth_success"
    );

    // Закрытие одного устройства не должно отключать второе.
    socket1.close();
    await new Promise(resolvePromise => setTimeout(resolvePromise, 150));
    assert(
      socket2.readyState === WebSocket.OPEN,
      "Второе устройство остаётся подключённым после закрытия первого"
    );

    console.log("\nВсе тесты одновременной авторизации пройдены.");
  } finally {
    if (originalDataDirectory === undefined) {
      delete process.env.DARK_CHESS_DATA_DIR;
    } else {
      process.env.DARK_CHESS_DATA_DIR = originalDataDirectory;
    }

    for (const socket of [firstSocket, secondSocket]) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      }
    }

    if (child && child.exitCode === null) {
      child.kill();
      await new Promise<void>(resolvePromise => {
        child!.once("exit", () => resolvePromise());
        setTimeout(() => resolvePromise(), 3000);
      });
    }

    await rm(testDirectory, { recursive: true, force: true });
  }
}

runTest().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
