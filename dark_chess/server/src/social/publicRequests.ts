
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { GameMode } from "./statistics";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export type PublicRequestStatus =
  | "open"
  | "joined"
  | "cancelled";

export interface PublicRequest {
  id: string;
  fromUserId: string;
  mode: GameMode;
  duration: number;
  status: PublicRequestStatus;
  createdAt: string;
  joinedByUserId: string | null;
  joinedAt: string | null;
}

const dataDirectory = join(process.cwd(), "data");
const requestsFile = join(dataDirectory, "publicRequests.json");

function validateDuration(mode: GameMode, duration: number): void {
  const allowed = mode === "blitz"
    ? [5, 10, 15]
    : [1, 3, 5, 10, 15, 30];

  if (!allowed.includes(duration)) {
    throw new Error("Недопустимая продолжительность заявки.");
  }
}

async function loadRequests(): Promise<PublicRequest[]> {
  try {
    const content = await readFile(requestsFile, "utf8");
    const data: unknown = JSON.parse(content);

    if (!Array.isArray(data)) {
      throw new Error("Некорректный файл открытых заявок.");
    }

    return data as PublicRequest[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveRequests(
  requests: PublicRequest[]
): Promise<void> {
  await writeJsonAtomically(requestsFile, requests);
}

export async function createPublicRequest(
  fromUserId: string,
  mode: GameMode,
  duration: number
): Promise<PublicRequest> {
  validateDuration(mode, duration);

  return withFileLock(requestsFile, async () => {
    const requests = await loadRequests();
    const now = new Date();

    const request: PublicRequest = {
      id: randomUUID(),
      fromUserId,
      mode,
      duration,
      status: "open",
      createdAt: now.toISOString(),
      joinedByUserId: null,
      joinedAt: null
    };

    requests.push(request);
    await saveRequests(requests);

    return request;
  });
}

export async function getPublicRequests(
  userId: string
): Promise<PublicRequest[]> {
  const requests = await loadRequests();

  return requests
    .filter(request =>
      request.status === "open" &&
      request.fromUserId !== userId
    )
    .sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
}

export async function getMyPublicRequests(
  userId: string
): Promise<PublicRequest[]> {
  const requests = await loadRequests();

  return requests
    .filter(request =>
      request.fromUserId === userId &&
      request.status === "open"
    )
    .sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
}

export async function joinPublicRequest(
  requestId: string,
  userId: string
): Promise<PublicRequest> {
  return withFileLock(requestsFile, async () => {
    const requests = await loadRequests();

    const request = requests.find(
      item => item.id === requestId
    );

    if (!request) {
      throw new Error("Открытая заявка не найдена.");
    }

    if (request.fromUserId === userId) {
      throw new Error("Нельзя присоединиться к собственной заявке.");
    }

    if (request.status !== "open") {
      throw new Error("Эта заявка уже недоступна.");
    }

    request.status = "joined";
    request.joinedByUserId = userId;
    request.joinedAt = new Date().toISOString();

    await saveRequests(requests);

    return request;
  });
}

export async function cancelPublicRequest(
  requestId: string,
  userId: string
): Promise<PublicRequest> {
  return withFileLock(requestsFile, async () => {
    const requests = await loadRequests();

    const request = requests.find(
      item => item.id === requestId
    );

    if (!request) {
      throw new Error("Открытая заявка не найдена.");
    }

    if (request.fromUserId !== userId) {
      throw new Error("Отменить заявку может только её автор.");
    }

    if (request.status !== "open") {
      throw new Error("Эта заявка уже недоступна.");
    }

    request.status = "cancelled";

    await saveRequests(requests);

    return request;
  });
}

