import { randomUUID } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";
import { withFileLock, writeJsonAtomically } from "../storage/jsonFile";

export type ModeratedChatType = "global" | "game";

export interface ChatModerationReport {
  id: string;
  reporterId: string;
  targetUserId: string;
  chatType: ModeratedChatType;
  chatId: string | null;
  messageId: string;
  messageText: string;
  reason: string;
  details: string;
  createdAt: string;
  status: "new" | "reviewed" | "dismissed";
}

const reportsFile = getDataFilePath("moderation-reports.json");
const blocksFile = getDataFilePath("moderation-blocks.json");

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJson<T>(path: string, value: T): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  await writeJsonAtomically(path, value);
}

type BlockState = Record<string, string[]>;

export async function getBlockedUserIds(userId: string): Promise<string[]> {
  return withFileLock(blocksFile, async () => {
    const state = await readJson<BlockState>(blocksFile, {});
    return Array.isArray(state[userId]) ? [...new Set(state[userId])] : [];
  });
}

export async function isUserBlocked(blockerId: string, blockedId: string): Promise<boolean> {
  if (!blockerId || !blockedId || blockerId === blockedId) return false;
  const blocked = await getBlockedUserIds(blockerId);
  return blocked.includes(blockedId);
}

export async function setUserBlocked(
  blockerId: string,
  blockedId: string,
  blocked: boolean
): Promise<{ success: boolean; blocked: boolean }> {
  if (!blockerId || !blockedId || blockerId === blockedId) {
    return { success: false, blocked: false };
  }

  return withFileLock(blocksFile, async () => {
    const state = await readJson<BlockState>(blocksFile, {});
    const current = new Set(Array.isArray(state[blockerId]) ? state[blockerId] : []);
    if (blocked) current.add(blockedId);
    else current.delete(blockedId);
    state[blockerId] = [...current];
    await writeJson(blocksFile, state);
    return { success: true, blocked };
  });
}

export async function createChatModerationReport(input: Omit<
  ChatModerationReport,
  "id" | "createdAt" | "status"
>): Promise<{ success: boolean; reportId?: string; duplicate?: boolean }> {
  if (!input.reporterId || !input.targetUserId ||
      input.reporterId === input.targetUserId ||
      !input.messageId || !input.messageText ||
      !["global", "game"].includes(input.chatType) ||
      input.reason.length < 2 || input.reason.length > 80 ||
      input.details.length > 1000) {
    return { success: false };
  }

  return withFileLock(reportsFile, async () => {
    const reports = await readJson<ChatModerationReport[]>(reportsFile, []);
    const duplicate = reports.find(report =>
      report.reporterId === input.reporterId &&
      report.chatType === input.chatType &&
      report.chatId === input.chatId &&
      report.messageId === input.messageId &&
      report.status !== "dismissed"
    );
    if (duplicate) return { success: true, reportId: duplicate.id, duplicate: true };

    const report: ChatModerationReport = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "new"
    };
    reports.push(report);
    await writeJson(reportsFile, reports);
    return { success: true, reportId: report.id, duplicate: false };
  });
}


export async function getModerationReports(
  status?: ChatModerationReport["status"]
): Promise<ChatModerationReport[]> {
  return withFileLock(reportsFile, async () => {
    const reports = await readJson<ChatModerationReport[]>(reportsFile, []);
    return reports
      .filter(report => !status || report.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}

export async function setModerationReportStatus(
  reportId: string,
  status: "reviewed" | "dismissed"
): Promise<boolean> {
  if (!reportId || (status !== "reviewed" && status !== "dismissed")) {
    return false;
  }
  return withFileLock(reportsFile, async () => {
    const reports = await readJson<ChatModerationReport[]>(reportsFile, []);
    const report = reports.find(item => item.id === reportId);
    if (!report) return false;
    report.status = status;
    await writeJson(reportsFile, reports);
    return true;
  });
}


const suspensionsFile = getDataFilePath("moderation-suspensions.json");

type ChatSuspensionState = Record<string, { suspendedAt: string }>;

export async function isChatPostingSuspended(userId: string): Promise<boolean> {
  if (!userId) return false;
  return withFileLock(suspensionsFile, async () => {
    const state = await readJson<ChatSuspensionState>(suspensionsFile, {});
    return Object.prototype.hasOwnProperty.call(state, userId);
  });
}

export async function setChatPostingSuspended(
  userId: string,
  suspended: boolean
): Promise<boolean> {
  if (!userId || userId.length > 128) return false;
  return withFileLock(suspensionsFile, async () => {
    const state = await readJson<ChatSuspensionState>(suspensionsFile, {});
    if (suspended) {
      state[userId] ??= { suspendedAt: new Date().toISOString() };
    } else {
      delete state[userId];
    }
    await writeJson(suspensionsFile, state);
    return true;
  });
}

/** Remove the exact reported chat message while preserving the report as evidence. */
export async function removeReportedMessage(
  reportId: string
): Promise<{ success: boolean; removed: boolean }> {
  const report = await withFileLock(reportsFile, async () => {
    const reports = await readJson<ChatModerationReport[]>(reportsFile, []);
    return reports.find(item => item.id === reportId) ?? null;
  });
  if (!report) return { success: false, removed: false };

  let removed = false;
  if (report.chatType === "global") {
    const file = getDataFilePath("global-chat.json");
    removed = await withFileLock(file, async () => {
      const messages = await readJson<Array<{ id: string }>>(file, []);
      const remaining = messages.filter(message => message.id !== report.messageId);
      if (remaining.length === messages.length) return false;
      await writeJson(file, remaining);
      return true;
    });
  } else if (report.chatType === "game" && report.chatId) {
    const file = getDataFilePath("game-chats.json");
    removed = await withFileLock(file, async () => {
      const chats = await readJson<Array<{ gameId: string; messages: Array<{ id: string }> }>>(file, []);
      const chat = chats.find(item => item.gameId === report.chatId);
      if (!chat) return false;
      const remaining = chat.messages.filter(message => message.id !== report.messageId);
      if (remaining.length === chat.messages.length) return false;
      chat.messages = remaining;
      await writeJson(file, chats);
      return true;
    });
  }

  if (removed) await setModerationReportStatus(reportId, "reviewed");
  return { success: true, removed };
}


/** Resolved reports are retained for at most two years from submission. */
export async function purgeExpiredModerationReports(cutoff: Date): Promise<number> {
  const cutoffMs = cutoff.getTime();
  return withFileLock(reportsFile, async () => {
    const reports = await readJson<ChatModerationReport[]>(reportsFile, []);
    const remaining = reports.filter(report =>
      report.status === "new" || Date.parse(report.createdAt) > cutoffMs
    );
    const removed = reports.length - remaining.length;
    if (removed > 0) await writeJson(reportsFile, remaining);
    return removed;
  });
}
