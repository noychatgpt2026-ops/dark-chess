
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { GameMode } from "./statistics";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export type InvitationStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "cancelled"
  | "expired";

export interface Invitation {
  id: string;
  fromUserId: string;
  toUserId: string;
  mode: GameMode;
  duration: number;
  status: InvitationStatus;
  createdAt: string;
  expiresAt: number;
  answeredAt: string | null;
}

const dataDirectory = join(process.cwd(), "data");
const invitationsFile = join(dataDirectory, "invitations.json");

function getDurationMs(mode: GameMode, duration: number): number {
  const allowed = mode === "blitz"
    ? [5, 10, 15]
    : [1, 3, 5, 10, 15, 30];

  if (!allowed.includes(duration)) {
    throw new Error("Недопустимая продолжительность приглашения.");
  }

  return duration * (
    mode === "blitz"
      ? 60 * 1000
      : 24 * 60 * 60 * 1000
  );
}

async function loadInvitations(): Promise<Invitation[]> {
  try {
    const content = await readFile(invitationsFile, "utf8");
    const data: unknown = JSON.parse(content);

    if (!Array.isArray(data)) {
      throw new Error("Некорректный файл приглашений.");
    }

    return data as Invitation[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveInvitations(
  invitations: Invitation[]
): Promise<void> {
  await writeJsonAtomically(invitationsFile, invitations);
}

function updateExpired(invitations: Invitation[]): boolean {
  const now = Date.now();
  let changed = false;

  for (const invitation of invitations) {
    if (
      invitation.status === "pending" &&
      invitation.expiresAt <= now
    ) {
      invitation.status = "expired";
      invitation.answeredAt = new Date(now).toISOString();
      changed = true;
    }
  }

  return changed;
}

export async function createInvitation(
  fromUserId: string,
  toUserId: string,
  mode: GameMode,
  duration: number
): Promise<Invitation> {
  if (fromUserId === toUserId) {
    throw new Error("Нельзя пригласить самого себя.");
  }

  const durationMs = getDurationMs(mode, duration);

  return withFileLock(invitationsFile, async () => {
    const invitations = await loadInvitations();
    updateExpired(invitations);

    const active = invitations.find(item =>
      item.status === "pending" &&
      (
        (item.fromUserId === fromUserId && item.toUserId === toUserId) ||
        (item.fromUserId === toUserId && item.toUserId === fromUserId)
      )
    );

    if (active) {
      throw new Error("Между этими игроками уже есть действующее приглашение.");
    }

    const now = Date.now();

    const invitation: Invitation = {
      id: randomUUID(),
      fromUserId,
      toUserId,
      mode,
      duration,
      status: "pending",
      createdAt: new Date(now).toISOString(),
      expiresAt: now + durationMs,
      answeredAt: null
    };

    invitations.push(invitation);
    await saveInvitations(invitations);

    return invitation;
  });
}

export async function getUserInvitations(
  userId: string
): Promise<Invitation[]> {
  return withFileLock(invitationsFile, async () => {
    const invitations = await loadInvitations();

    if (updateExpired(invitations)) {
      await saveInvitations(invitations);
    }

    return invitations
      .filter(item =>
        item.fromUserId === userId ||
        item.toUserId === userId
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}

export async function respondToInvitation(
  invitationId: string,
  userId: string,
  accept: boolean
): Promise<Invitation> {
  return withFileLock(invitationsFile, async () => {
    const invitations = await loadInvitations();
    updateExpired(invitations);

    const invitation = invitations.find(
      item => item.id === invitationId
    );

    if (!invitation) {
      throw new Error("Приглашение не найдено.");
    }

    if (invitation.toUserId !== userId) {
      throw new Error("Это приглашение адресовано другому игроку.");
    }

    if (invitation.status !== "pending") {
      throw new Error("Приглашение уже неактивно.");
    }

    if (accept) {
      const alreadyAccepted = invitations.some(item =>
        item.id !== invitation.id &&
        item.status === "accepted" &&
        (
          (item.fromUserId === invitation.fromUserId && item.toUserId === invitation.toUserId) ||
          (item.fromUserId === invitation.toUserId && item.toUserId === invitation.fromUserId)
        )
      );

      if (alreadyAccepted) {
        throw new Error("Между этими игроками уже принято другое приглашение.");
      }

      // Закрываем встречные заявки, оставшиеся от старых версий данных.
      const now = new Date().toISOString();
      for (const other of invitations) {
        if (
          other.id !== invitation.id &&
          other.status === "pending" &&
          (
            (other.fromUserId === invitation.fromUserId && other.toUserId === invitation.toUserId) ||
            (other.fromUserId === invitation.toUserId && other.toUserId === invitation.fromUserId)
          )
        ) {
          other.status = "cancelled";
          other.answeredAt = now;
        }
      }
    }

    invitation.status = accept ? "accepted" : "rejected";
    invitation.answeredAt = new Date().toISOString();

    await saveInvitations(invitations);

    return invitation;
  });
}

export async function cancelInvitation(
  invitationId: string,
  userId: string
): Promise<Invitation> {
  return withFileLock(invitationsFile, async () => {
    const invitations = await loadInvitations();
    updateExpired(invitations);

    const invitation = invitations.find(
      item => item.id === invitationId
    );

    if (!invitation) {
      throw new Error("Приглашение не найдено.");
    }

    if (invitation.fromUserId !== userId) {
      throw new Error("Отменить приглашение может только отправитель.");
    }

    if (invitation.status !== "pending") {
      throw new Error("Приглашение уже неактивно.");
    }

    invitation.status = "cancelled";
    invitation.answeredAt = new Date().toISOString();

    await saveInvitations(invitations);

    return invitation;
  });
}


/**
 * Возвращает приглашение в pending, если после принятия не удалось
 * создать партию. Повторный ответ не может отменить чужое/более новое состояние.
 */
export async function rollbackAcceptedInvitation(
  invitationId: string,
  userId: string
): Promise<boolean> {
  return withFileLock(invitationsFile, async () => {
    const invitations = await loadInvitations();
    const invitation = invitations.find(item => item.id === invitationId);

    if (
      !invitation ||
      invitation.toUserId !== userId ||
      invitation.status !== "accepted"
    ) {
      return false;
    }

    if (invitation.expiresAt <= Date.now()) {
      invitation.status = "expired";
      invitation.answeredAt = new Date().toISOString();
    } else {
      invitation.status = "pending";
      invitation.answeredAt = null;
    }

    await saveInvitations(invitations);
    return invitation.status === "pending";
  });
}
