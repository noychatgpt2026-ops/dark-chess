import { randomUUID } from "node:crypto";
import { readFile, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";
import { withFileLock, writeJsonAtomically } from "../storage/jsonFile";

const deletionFile = getDataFilePath("account-deletions.json");
const DELETED_USER = "deleted-user";

type DeletionState = Record<string, { startedAt: string }>;

async function readDeletionState(): Promise<DeletionState> {
  try {
    const value: unknown = JSON.parse(await readFile(deletionFile, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Некорректный журнал удаления аккаунтов.");
    }
    return value as DeletionState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function getPendingAccountDeletionIds(): Promise<Set<string>> {
  return withFileLock(deletionFile, async () =>
    new Set(Object.keys(await readDeletionState()))
  );
}

export async function isAccountDeletionPending(userId: string): Promise<boolean> {
  const pending = await getPendingAccountDeletionIds();
  return pending.has(userId);
}

export async function markAccountDeletionPending(userId: string): Promise<void> {
  await withFileLock(deletionFile, async () => {
    const state = await readDeletionState();
    state[userId] ??= { startedAt: new Date().toISOString() };
    await writeJsonAtomically(deletionFile, state);
  });
}

async function clearDeletionPending(userId: string): Promise<void> {
  await withFileLock(deletionFile, async () => {
    const state = await readDeletionState();
    delete state[userId];
    await writeJsonAtomically(deletionFile, state);
  });
}

async function mutateArrayFile(
  fileName: string,
  mutate: (items: Record<string, any>[]) => Record<string, any>[]
): Promise<void> {
  const path = getDataFilePath(fileName);
  await withFileLock(path, async () => {
    let items: Record<string, any>[];
    try {
      const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!Array.isArray(parsed)) throw new Error(`Некорректный файл ${fileName}.`);
      items = parsed as Record<string, any>[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const next = mutate(items);
    await writeJsonAtomically(path, next);
  });
}

async function mutateObjectFile(
  fileName: string,
  mutate: (value: Record<string, any>) => Record<string, any>
): Promise<void> {
  const path = getDataFilePath(fileName);
  await withFileLock(path, async () => {
    let value: Record<string, any>;
    try {
      const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`Некорректный файл ${fileName}.`);
      }
      value = parsed as Record<string, any>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    await writeJsonAtomically(path, mutate(value));
  });
}

/**
 * Idempotent, resumable account-data cleanup. The pending marker is written
 * first and removed only after every store and avatar file has been processed.
 * Each JSON file is updated atomically under the same per-file lock used by
 * normal application writes.
 */
export async function deleteAccountData(userId: string): Promise<void> {
  if (!userId) throw new Error("Не указан ID аккаунта.");
  await markAccountDeletionPending(userId);

  // Credentials and sessions.
  await mutateArrayFile("sessions.json", rows =>
    rows.filter(row => row.userId !== userId)
  );
  await mutateArrayFile("accounts.json", rows =>
    rows.filter(row => row.id !== userId)
  );

  // Profile, nickname history, avatar reference and statistics.
  await mutateArrayFile("profiles.json", rows =>
    rows.filter(row => row.userId !== userId)
  );
  await mutateArrayFile("statistics.json", rows =>
    rows.filter(row => row.userId !== userId)
  );

  // Finished games remain available to the opponent, but no longer identify
  // the deleted account. A fresh opaque ID is used separately in each game.
  await mutateArrayFile("completed-games.json", rows => {
    let changed = false;
    for (const game of rows) {
      if (game.whitePlayerId === userId) {
        const anonymousId = `anonymous-${randomUUID()}`;
        game.whitePlayerId = anonymousId;
        game.whiteNickname = "Удалённый пользователь";
        if (game.winnerId === userId) game.winnerId = anonymousId;
        if (game.lastMoveAtByPlayer) delete game.lastMoveAtByPlayer[userId];
        changed = true;
      }
      if (game.blackPlayerId === userId) {
        const anonymousId = `anonymous-${randomUUID()}`;
        game.blackPlayerId = anonymousId;
        game.blackNickname = "Удалённый пользователь";
        if (game.winnerId === userId) game.winnerId = anonymousId;
        if (game.lastMoveAtByPlayer) delete game.lastMoveAtByPlayer[userId];
        changed = true;
      }
    }
    return changed ? rows : rows;
  });

  // Invitations, public requests and rematch offers.
  await mutateArrayFile("invitations.json", rows =>
    rows.filter(row => row.fromUserId !== userId && row.toUserId !== userId)
  );
  await mutateArrayFile("publicRequests.json", rows => {
    const next = rows.filter(row => row.fromUserId !== userId);
    for (const row of next) {
      if (row.joinedByUserId === userId) {
        row.joinedByUserId = null;
        row.joinedAt = null;
        if (row.status === "joined") row.status = "open";
      }
    }
    return next;
  });
  await mutateArrayFile("rematch-offers.json", rows =>
    rows.filter(row => row.userId !== userId && row.opponentUserId !== userId)
  );

  // Remove only this user's chat messages and read markers.
  await mutateArrayFile("game-chats.json", rows => {
    for (const chat of rows) {
      chat.messages = (chat.messages ?? []).filter((message: Record<string, any>) =>
        message.authorId !== userId
      );
      if (chat.readAtByPlayer) delete chat.readAtByPlayer[userId];
    }
    return rows;
  });
  await mutateArrayFile("global-chat.json", rows =>
    rows.filter(row => row.authorId !== userId)
  );
  await mutateObjectFile("global-chat-read-state.json", state => {
    delete state[userId];
    return state;
  });

  // Keep the report text as moderation evidence, but unlink the deleted
  // reporter/target identity. The report can still be reviewed by moderators.
  await mutateArrayFile("moderation-reports.json", rows => {
    for (const report of rows) {
      if (report.reporterId === userId) report.reporterId = DELETED_USER;
      if (report.targetUserId === userId) report.targetUserId = DELETED_USER;
      if (report.reporterId === DELETED_USER || report.targetUserId === DELETED_USER) {
        report.details = "";
      }
    }
    return rows;
  });
  await mutateObjectFile("moderation-blocks.json", state => {
    delete state[userId];
    for (const [blockerId, blockedIds] of Object.entries(state)) {
      if (Array.isArray(blockedIds)) {
        state[blockerId] = blockedIds.filter((blockedId: string) => blockedId !== userId);
      }
    }
    return state;
  });
  await mutateObjectFile("moderation-suspensions.json", state => {
    delete state[userId];
    return state;
  });

  // Active-game records are removed by the WebSocket handler before this
  // cleanup; this filter is also required for crash recovery at server startup.
  await mutateArrayFile("active-games.json", rows =>
    rows.filter(row => row.whitePlayerId !== userId && row.blackPlayerId !== userId)
  );

  // Delete every supported avatar extension, including files left by older
  // profile versions.
  const avatarDirectory = join(dataDirectory, "avatars");
  try {
    const files = await readdir(avatarDirectory);
    for (const file of files) {
      if (/^[A-Za-z0-9_-]+\.(jpg|png|webp)$/i.test(file) &&
          file.slice(0, file.lastIndexOf(".")) === userId) {
        await unlink(join(avatarDirectory, file));
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  await clearDeletionPending(userId);
}

/** Completes deletions interrupted by a process exit, before active games load. */
export async function resumePendingAccountDeletions(
  beforeCleanup?: (userId: string) => Promise<void>
): Promise<number> {
  const pending = await withFileLock(deletionFile, async () =>
    Object.keys(await readDeletionState())
  );
  let completed = 0;
  for (const userId of pending) {
    try {
      await beforeCleanup?.(userId);
      await deleteAccountData(userId);
      completed++;
    } catch (error) {
      // One damaged store must not prevent the chess server from starting.
      // The pending marker remains, so this deletion can be retried next time.
      console.error("Не удалось восстановить удаление аккаунта:", userId, error);
    }
  }
  return completed;
}
