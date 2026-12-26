
import {
  createHash,
  randomBytes
} from "node:crypto";

import { readFile } from "node:fs/promises";

import { getDataFilePath } from "../storage/dataDirectory";
import { isAccountDeletionPending } from "./accountDeletion";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

interface Session {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

const sessionsFile = getDataFilePath("sessions.json");

const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function loadSessions(): Promise<Session[]> {
  try {
    const content = await readFile(sessionsFile, "utf8");
    const sessions: unknown = JSON.parse(content);

    return Array.isArray(sessions) ? sessions as Session[] : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveSessions(sessions: Session[]): Promise<void> {
  await writeJsonAtomically(sessionsFile, sessions);
}

export async function createSession(userId: string): Promise<string> {
  if (await isAccountDeletionPending(userId)) {
    throw new Error("Аккаунт находится в процессе удаления.");
  }
  const token = randomBytes(32).toString("hex");

  await withFileLock(sessionsFile, async () => {
    if (await isAccountDeletionPending(userId)) {
      throw new Error("Аккаунт находится в процессе удаления.");
    }
    const sessions = await loadSessions();
    const now = Date.now();

    const activeSessions = sessions.filter(
      session => session.expiresAt > now
    );

    activeSessions.push({
      tokenHash: hashToken(token),
      userId,
      expiresAt: now + SESSION_DURATION
    });

    await saveSessions(activeSessions);
  });

  return token;
}

export async function validateSession(
  token: string
): Promise<string | null> {
  if (typeof token !== "string" || token.length !== 64) {
    return null;
  }

  return withFileLock(sessionsFile, async () => {
    const sessions = await loadSessions();
    const now = Date.now();

    const activeSessions = sessions.filter(
      session => session.expiresAt > now
    );

    if (activeSessions.length !== sessions.length) {
      await saveSessions(activeSessions);
    }

    const tokenHash = hashToken(token);

    const session = activeSessions.find(
      item => item.tokenHash === tokenHash
    );

    if (!session || await isAccountDeletionPending(session.userId)) return null;
    return session.userId;
  });
}
