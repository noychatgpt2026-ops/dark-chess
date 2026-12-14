
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";

const PORT = 3000;
const URL = `ws://127.0.0.1:${PORT}`;
const ROOT = __dirname;

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function assertPortFree(): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const server = net.createServer();

    server.once("error", () => {
      reject(
        new Error(
          `Порт ${PORT} уже занят. Останови работающий сервер и повтори тест.`
        )
      );
    });

    server.listen(PORT, "127.0.0.1", () => {
      server.close(error => {
        if (error) reject(error);
        else resolvePromise();
      });
    });
  });
}

async function waitForPort(
  child: ChildProcess,
  timeoutMs = 15000
): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error("Тестовый сервер завершился до запуска.");
    }

    const connected = await new Promise<boolean>(resolvePromise => {
      const socket = net.createConnection(
        { host: "127.0.0.1", port: PORT },
        () => {
          socket.destroy();
          resolvePromise(true);
        }
      );

      socket.once("error", () => resolvePromise(false));
    });

    if (connected) return;

    await delay(200);
  }

  throw new Error("Тестовый сервер не запустился за 15 секунд.");
}

function waitForOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (socket.readyState === WebSocket.OPEN) {
      resolvePromise();
      return;
    }

    socket.once("open", () => resolvePromise());
    socket.once("error", reject);
  });
}

function waitForAuthResult(socket: WebSocket): Promise<any> {
  return new Promise((resolvePromise, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Не получен ответ авторизации за 10 секунд."));
    }, 10000);

    const cleanup = () => {
      clearTimeout(timeout);
      socket.off("message", onMessage);
      socket.off("error", onError);
    };

    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    const onMessage = (data: Buffer | ArrayBuffer | Buffer[]) => {
      let message: any;

      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }

      if (
        message.type !== "auth_success" &&
        message.type !== "error"
      ) {
        return;
      }

      cleanup();
      resolvePromise(message);
    };

    socket.on("message", onMessage);
    socket.on("error", onError);
  });
}

async function closeSocket(socket: WebSocket): Promise<void> {
  if (socket.readyState === WebSocket.CLOSED) return;

  await new Promise<void>(resolvePromise => {
    const timeout = setTimeout(resolvePromise, 3000);

    socket.once("close", () => {
      clearTimeout(timeout);
      resolvePromise();
    });

    if (socket.readyState === WebSocket.OPEN) {
      socket.close();
    } else {
      socket.terminate();
    }
  });
}

async function main(): Promise<void> {
  let tempDirectory: string | undefined;
  let child: ChildProcess | undefined;
  const sockets: WebSocket[] = [];

  try {
    await assertPortFree();

    tempDirectory = await mkdtemp(
      join(tmpdir(), "dark-chess-auth-test-")
    );

    const tsxCli = resolve(
      ROOT,
      "node_modules",
      "tsx",
      "dist",
      "cli.mjs"
    );

    const serverFile = resolve(ROOT, "server.ts");

    console.log("Запускаю изолированный тестовый сервер...");

    child = spawn(
      process.execPath,
      [tsxCli, serverFile],
      {
        cwd: tempDirectory,
        env: {
          ...process.env,
          DARK_CHESS_DATA_DIR: join(tempDirectory, "data")
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    child.stdout?.on("data", data => {
      process.stdout.write(`[Сервер] ${data}`);
    });

    child.stderr?.on("data", data => {
      process.stderr.write(`[Сервер] ${data}`);
    });

    await waitForPort(child);

    console.log("Сервер запущен.");

    const registrationSocket = new WebSocket(URL);
    sockets.push(registrationSocket);

    await waitForOpen(registrationSocket);

    const registrationResult = waitForAuthResult(registrationSocket);

    const login = `test${Date.now().toString().slice(-10)}`;
    const password = "TestPassword_123";

    registrationSocket.send(
      JSON.stringify({
        type: "register",
        login,
        password
      })
    );

    const registered = await registrationResult;

    if (registered.type !== "auth_success" || !registered.token) {
      throw new Error(
        `Не удалось создать тестовый аккаунт: ${JSON.stringify(registered)}`
      );
    }

    const token = registered.token;

    console.log("Тестовый аккаунт создан.");

    await closeSocket(registrationSocket);
    await delay(300);

    const socket1 = new WebSocket(URL);
    const socket2 = new WebSocket(URL);

    sockets.push(socket1, socket2);

    await Promise.all([
      waitForOpen(socket1),
      waitForOpen(socket2)
    ]);

    const result1 = waitForAuthResult(socket1);
    const result2 = waitForAuthResult(socket2);

    // Оба подключения отправляют один и тот же токен.
    socket1.send(
      JSON.stringify({
        type: "authenticate",
        token
      })
    );

    socket2.send(
      JSON.stringify({
        type: "authenticate",
        token
      })
    );

    const [answer1, answer2] = await Promise.all([
      result1,
      result2
    ]);

    const answers = [answer1, answer2];

    const successCount = answers.filter(
      answer => answer.type === "auth_success"
    ).length;

    const duplicateCount = answers.filter(
      answer =>
        answer.type === "error" &&
        answer.message === "Этот аккаунт уже подключён."
    ).length;

    console.log("Ответ первого подключения:", answer1);
    console.log("Ответ второго подключения:", answer2);

    if (successCount === 1 && duplicateCount === 1) {
      console.log("");
      console.log("PASS: одновременная авторизация защищена.");
      console.log("PASS: авторизовано ровно одно подключение.");
      console.log("PASS: второе подключение отклонено.");
    } else {
      throw new Error(
        `Проверка не пройдена. Успешных входов: ${successCount}, отказов: ${duplicateCount}.`
      );
    }

    // Проверяем повторное подключение после обрыва WebSocket.
    const activeSocket =
      answer1.type === "auth_success" ? socket1 : socket2;

    console.log("");
    console.log("Принудительно обрываю активное соединение...");

    activeSocket.terminate();

    // Даём серверу обработать отключение и освободить аккаунт.
    await delay(700);

    console.log("Проверяю повторную авторизацию с прежним токеном...");

    const reconnectSocket = new WebSocket(URL);
    sockets.push(reconnectSocket);

    await waitForOpen(reconnectSocket);

    const reconnectResult = waitForAuthResult(reconnectSocket);

    reconnectSocket.send(
      JSON.stringify({
        type: "authenticate",
        token
      })
    );

    const reconnectAnswer = await reconnectResult;

    console.log("Ответ повторного подключения:", reconnectAnswer);

    if (reconnectAnswer.type !== "auth_success") {
      throw new Error(
        "Повторная авторизация после обрыва не удалась."
      );
    }

    console.log("PASS: после обрыва соединения повторный вход разрешён.");
  } finally {
    for (const socket of sockets) {
      await closeSocket(socket).catch(() => {});
    }

    if (child && child.exitCode === null) {
      child.kill();

      await Promise.race([
        new Promise<void>(resolvePromise => {
          child!.once("exit", () => resolvePromise());
        }),
        delay(3000)
      ]);
    }

    if (tempDirectory) {
      await rm(tempDirectory, {
        recursive: true,
        force: true
      });
    }

    console.log("Временные тестовые данные очищены.");
  }
}

main().catch(error => {
  console.error("");
  console.error("FAIL:", error.message);
  process.exitCode = 1;
});
