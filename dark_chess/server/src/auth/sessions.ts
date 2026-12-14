
import {
  createHash,
  randomBytes
} from "node:crypto";

import {
  readFile,
  writeFile,
  mkdir,
  rename
} from "node:fs/promises";

import { join } from "node:path";

interface Session {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

const dataDirectory = join(process.cwd(), "data");
const sessionsFile = join(dataDirectory, "sessions.json");

const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function loadSessions(): Promise<Session[]> {
  await mkdir(dataDirectory, { recursive: true });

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
  await mkdir(dataDirectory, { recursive: true });

  const temporaryFile = sessionsFile + ".tmp";

  await writeFile(
    temporaryFile,
    JSON.stringify(sessions, null, 2),
    "utf8"
  );

  await rename(temporaryFile, sessionsFile);
}

export async function createSession(userId: string): Promise<string> {
  const sessions = await loadSessions();
  const now = Date.now();

  const activeSessions = sessions.filter(
    session => session.expiresAt > now
  );

  const token = randomBytes(32).toString("hex");

  activeSessions.push({
    tokenHash: hashToken(token),
    userId,
    expiresAt: now + SESSION_DURATION
  });

  await saveSessions(activeSessions);

  return token;
}

export async function validateSession(
  token: string
): Promise<string | null> {
  if (typeof token !== "string" || token.length !== 64) {
    return null;
  }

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

  return session?.userId ?? null;
}
