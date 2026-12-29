import { mkdir, readFile } from "node:fs/promises";
import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";
import { withFileLock, writeJsonAtomically } from "../storage/jsonFile";

export interface PushDevice {
  userId: string;
  token: string;
  updatedAt: string;
}

const devicesFile = getDataFilePath("push-devices.json");
let mutationQueue: Promise<void> = Promise.resolve();

function withMutationLock<T>(operation: () => Promise<T>): Promise<T> {
  const result = mutationQueue.then(operation, operation);
  mutationQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function loadDevices(): Promise<PushDevice[]> {
  await mkdir(dataDirectory, { recursive: true });
  try {
    const parsed: unknown = JSON.parse(await readFile(devicesFile, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("Некорректный файл push-токенов.");
    return parsed.filter((item): item is PushDevice =>
      !!item &&
      typeof item === "object" &&
      typeof (item as PushDevice).userId === "string" &&
      typeof (item as PushDevice).token === "string"
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function saveDevices(devices: PushDevice[]): Promise<void> {
  await writeJsonAtomically(devicesFile, devices);
}

export async function registerPushDevice(userId: string, token: string): Promise<void> {
  const normalizedToken = token.trim();
  if (!normalizedToken || normalizedToken.length > 4096) {
    throw new Error("Некорректный push-токен.");
  }

  await withMutationLock(() => withFileLock(devicesFile, async () => {
    const devices = await loadDevices();
    const remaining = devices.filter(item => item.token !== normalizedToken);
    remaining.push({
      userId,
      token: normalizedToken,
      updatedAt: new Date().toISOString()
    });
    await saveDevices(remaining);
  }));
}

export async function unregisterPushDevice(userId: string, token: string): Promise<void> {
  const normalizedToken = token.trim();
  if (!normalizedToken) return;

  await withMutationLock(() => withFileLock(devicesFile, async () => {
    const devices = await loadDevices();
    await saveDevices(devices.filter(item =>
      !(item.userId === userId && item.token === normalizedToken)
    ));
  }));
}

export async function removePushDevicesForUser(userId: string): Promise<void> {
  await withMutationLock(() => withFileLock(devicesFile, async () => {
    const devices = await loadDevices();
    await saveDevices(devices.filter(item => item.userId !== userId));
  }));
}

export async function getPushDevicesForUser(userId: string): Promise<PushDevice[]> {
  return (await loadDevices()).filter(item => item.userId === userId);
}

export async function sendTurnPush(
  userId: string,
  gameId: string,
  opponentNickname: string,
  mode: string
): Promise<void> {
  const projectId = process.env.DARK_CHESS_RUSTORE_PROJECT_ID?.trim();
  const serviceToken = process.env.DARK_CHESS_RUSTORE_SERVICE_TOKEN?.trim();
  if (!projectId || !serviceToken) return;

  const devices = await getPushDevicesForUser(userId);
  if (devices.length === 0) return;

  const modeTitle = mode === "correspondence" ? "заочной партии" : "партии";
  await Promise.all(devices.map(async device => {
    try {
      const response = await fetch(
        `https://vkpns-dg.rustore.ru/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
        {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${serviceToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            message: {
              token: device.token,
              notification: {
                title: "Ваш ход",
                body: `${opponentNickname} сделал ход. Ваш ход в ${modeTitle}.`
              },
              data: {
                type: "your_turn",
                gameId
              },
              android: {
                ttl: "86400s",
                notification: {
                  title: "Ваш ход",
                  body: `${opponentNickname} сделал ход. Ваш ход в ${modeTitle}.`,
                  channel_id: "game_turn_alerts",
                  icon: "ic_stat_chess_badge",
                  color: "#55C6A9"
                }
              }
            }
          }),
          signal: AbortSignal.timeout(10_000)
        }
      );

      if (response.status === 404) {
        await unregisterPushDevice(userId, device.token);
      } else if (!response.ok) {
        // Не выводим тело ответа: оно может содержать диагностические данные провайдера.
        console.error("RuStore Push вернул HTTP", response.status);
      }
    } catch (error) {
      console.error("Не удалось отправить push-уведомление о ходе:", error);
    }
  }));
}
