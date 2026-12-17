
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { GameMode } from "./statistics";

import { getDataFilePath } from "../storage/dataDirectory";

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
  expiresAt?: string;
  joinedByUserId: string | null;
  joinedAt: string | null;
}

const requestsFile = getDataFilePath("publicRequests.json");

function validateDuration(mode: GameMode, duration: number): void {
  const allowed = mode === "blitz"
    ? [5, 10, 15]
    : [1, 3, 5, 10, 15, 30];

  if (!allowed.includes(duration)) {
    throw new Error("Недопустимая продолжительность заявки.");
  }
}

function requestExpiresAt(request: PublicRequest): number {
  const explicit = request.expiresAt ? Date.parse(request.expiresAt) : NaN;
  if (Number.isFinite(explicit)) return explicit;
  const created = Date.parse(request.createdAt);
  if (!Number.isFinite(created)) return 0;
  const lifetime = request.duration * (request.mode === "blitz" ? 60_000 : 86_400_000);
  return created + lifetime;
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
      expiresAt: new Date(now.getTime() + duration * (mode === "blitz" ? 60_000 : 86_400_000)).toISOString(),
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
      requestExpiresAt(request) > Date.now() &&
      request.fromUserId !== userId
    )
    .map(request => ({
      ...request,
      expiresAt: new Date(requestExpiresAt(request)).toISOString()
    }))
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
      request.status === "open" &&
      requestExpiresAt(request) > Date.now()
    )
    .map(request => ({
      ...request,
      expiresAt: new Date(requestExpiresAt(request)).toISOString()
    }))
    .sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
}

/**
 * Builds all online users' public-request lists from one disk snapshot.
 * This avoids loading the same JSON file twice for every connected user.
 */
export async function getPublicRequestLists(
  userIds: string[]
): Promise<Map<string, { requests: PublicRequest[]; myRequests: PublicRequest[] }>> {
  const requests = await loadRequests();
  const now = Date.now();
  const activeRequests = requests
    .filter(request =>
      request.status === "open" &&
      requestExpiresAt(request) > now
    )
    .map(request => ({
      ...request,
      expiresAt: new Date(requestExpiresAt(request)).toISOString()
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const result = new Map<
    string,
    { requests: PublicRequest[]; myRequests: PublicRequest[] }
  >();

  for (const userId of userIds) {
    result.set(userId, {
      requests: activeRequests.filter(request => request.fromUserId !== userId),
      myRequests: activeRequests.filter(request => request.fromUserId === userId)
    });
  }

  return result;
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

    if (request.status !== "open" || requestExpiresAt(request) <= Date.now()) {
      throw new Error("Срок действия заявки истёк или она уже недоступна.");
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



/**
 * Освобождает заявку, если после присоединения не удалось создать партию.
 * Откат возможен только для того игрока, который занял именно эту заявку.
 */
export async function rollbackJoinedPublicRequest(
  requestId: string,
  userId: string
): Promise<boolean> {
  return withFileLock(requestsFile, async () => {
    const requests = await loadRequests();
    const request = requests.find(item => item.id === requestId);

    if (
      !request ||
      request.status !== "joined" ||
      request.joinedByUserId !== userId
    ) {
      return false;
    }

    if (requestExpiresAt(request) <= Date.now()) {
      request.status = "cancelled";
    } else {
      request.status = "open";
    }
    request.joinedByUserId = null;
    request.joinedAt = null;

    await saveRequests(requests);
    return request.status === "open";
  });
}
