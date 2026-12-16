import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function ensurePortIsFree(port: number): Promise<void> {
  const probe = createServer();

  await new Promise<void>((resolvePromise, reject) => {
    probe.once("error", error => reject(
      new Error(`Порт ${port} уже занят. Останови другой сервер и повтори тест. (${error.message})`)
    ));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(error => error ? reject(error) : resolvePromise());
    });
  });
}

function waitForServer(
  child: ChildProcess,
  output: string[],
  expected: string,
  timeoutMs = 15000
): Promise<void> {
  if (output.some(line => line.includes(expected))) return Promise.resolve();

  return new Promise((resolvePromise, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Тестовый сервер не запустился вовремя."));
    }, timeoutMs);

    const check = () => {
      if (output.some(line => line.includes(expected))) {
        cleanup();
        resolvePromise();
      }
    };
    const onExit = () => {
      cleanup();
      reject(new Error("Тестовый сервер завершился до запуска."));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("exit", onExit);
    };

    child.on("exit", onExit);
    const poll = setInterval(() => {
      check();
      if (output.some(line => line.includes(expected))) clearInterval(poll);
    }, 25);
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

  const originalCwd = process.cwd();
  const testDirectory = await mkdtemp(join(tmpdir(), "dark-chess-heartbeat-"));
  const dataDirectory = join(testDirectory, "data");
  await mkdir(dataDirectory, { recursive: true });
  await ensurePortIsFree(3000);

  let child: ChildProcess | null = null;
  let socket: WebSocket | null = null;
  const output: string[] = [];

  try {
    child = spawn(
      process.execPath,
      [tsxCli, serverFile],
      {
        cwd: testDirectory,
        env: {
          ...process.env,
          DARK_CHESS_DATA_DIR: dataDirectory,
          DARK_CHESS_HEARTBEAT_INTERVAL_MS: "250"
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    const collect = (data: Buffer) => {
      for (const line of data.toString().split(/\\r?\\n/).filter(Boolean)) {
        output.push(line);
        console.log(`[server] ${line}`);
      }
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);

    await waitForServer(child, output, "Шахматный сервер запущен на порту 3000");

    // autoPong:false имитирует соединение, которое больше не отвечает на ping.
    socket = new WebSocket("ws://127.0.0.1:3000", { autoPong: false });

    let pingCount = 0;
    socket.on("ping", () => {
      pingCount++;
    });

    await new Promise<void>((resolvePromise, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Сервер не отключил клиента без pong в течение 5 секунд."));
      }, 5000);

      const cleanup = () => {
        clearTimeout(timeout);
        socket?.off("close", onClose);
        socket?.off("error", onError);
      };
      const onClose = () => {
        cleanup();
        resolvePromise();
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };

      socket!.once("close", onClose);
      socket!.once("error", onError);
    });

    assert(pingCount >= 1, "Клиент получил heartbeat ping от сервера");
    assert(
      socket.readyState === WebSocket.CLOSED,
      "Сервер принудительно закрыл соединение без ответа pong"
    );

    // Проверяем серверный лимит входящего WebSocket-кадра.
    socket = new WebSocket("ws://127.0.0.1:3000");

    await new Promise<void>((resolvePromise, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Соединение для проверки лимита не открылось вовремя."));
      }, 5000);
      const cleanup = () => {
        clearTimeout(timeout);
        socket?.off("open", onOpen);
        socket?.off("error", onError);
      };
      const onOpen = () => {
        cleanup();
        resolvePromise();
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };
      socket!.once("open", onOpen);
      socket!.once("error", onError);
    });

    const oversizedCloseCode = await new Promise<number>((resolvePromise, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Сервер не закрыл соединение с чрезмерно большим сообщением."));
      }, 5000);
      const cleanup = () => {
        clearTimeout(timeout);
        socket?.off("close", onClose);
        socket?.off("error", onError);
      };
      const onClose = (code: number) => {
        cleanup();
        resolvePromise(code);
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };
      socket!.once("close", onClose);
      socket!.once("error", onError);
      socket!.send("x".repeat(1024 * 1024 + 1));
    });

    assert(
      oversizedCloseCode === 1009,
      "Сервер отклоняет WebSocket-сообщения больше 1 МБ"
    );

    // Проверяем, что некорректный JSON и неверная форма сообщения
    // обрабатываются безопасно и не роняют соединение.
    socket = new WebSocket("ws://127.0.0.1:3000");
    // Начинаем принимать сообщения сразу после создания сокета:
    // auth_required может прийти раньше события open.
    const incomingMessages: Buffer[] = [];
    const messageWaiters: Array<(data: Buffer) => void> = [];
    socket.on("message", (data: Buffer) => {
      const waiter = messageWaiters.shift();
      if (waiter) {
        waiter(data);
      } else {
        incomingMessages.push(data);
      }
    });

    await new Promise<void>((resolvePromise, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Соединение для проверки входных сообщений не открылось."));
      }, 5000);
      const cleanup = () => {
        clearTimeout(timeout);
        socket?.off("open", onOpen);
        socket?.off("error", onError);
      };
      const onOpen = () => {
        cleanup();
        resolvePromise();
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };
      socket!.once("open", onOpen);
      socket!.once("error", onError);
    });

    const receiveJson = (): Promise<Record<string, unknown>> =>
      new Promise((resolvePromise, reject) => {
        const timeout = setTimeout(() => {
          cleanup();
          reject(new Error("Сервер не ответил на некорректное сообщение."));
        }, 5000);
        const cleanup = () => {
          clearTimeout(timeout);
          socket?.off("error", onError);
        };
        const parseMessage = (data: Buffer) => {
          cleanup();
          try {
            const parsed: unknown = JSON.parse(data.toString());
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
              reject(new Error("Сервер вернул ответ неожиданного формата."));
              return;
            }
            resolvePromise(parsed as Record<string, unknown>);
          } catch (error) {
            reject(error);
          }
        };
        const onError = (error: Error) => {
          cleanup();
          reject(error);
        };

        socket!.once("error", onError);
        const queuedMessage = incomingMessages.shift();
        if (queuedMessage) {
          parseMessage(queuedMessage);
        } else {
          messageWaiters.push(parseMessage);
        }
      });

    const initialResponse = await receiveJson();
    assert(
      initialResponse.type === "auth_required",
      "Сервер требует авторизацию при новом подключении"
    );

    socket.send("{");
    const malformedJsonResponse = await receiveJson();
    assert(
      malformedJsonResponse.type === "error" &&
      malformedJsonResponse.message === "Некорректный формат сообщения.",
      "Сервер корректно отклоняет некорректный JSON"
    );

    socket.send("[]");
    const invalidShapeResponse = await receiveJson();
    assert(
      invalidShapeResponse.type === "error" &&
      invalidShapeResponse.message === "Сообщение должно быть объектом.",
      "Сервер отклоняет массив вместо объекта команды"
    );
    assert(
      socket.readyState === WebSocket.OPEN,
      "Некорректные сообщения не разрывают исправное соединение"
    );

    console.log("\\nТесты heartbeat, лимита сообщений и проверки входных данных пройдены.");
  } finally {
    if (
      socket &&
      socket.readyState !== WebSocket.CLOSED &&
      socket.readyState !== WebSocket.CLOSING
    ) {
      socket.terminate();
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

    process.chdir(originalCwd);
    await rm(testDirectory, { recursive: true, force: true });
  }
}

runTest().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
