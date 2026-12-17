import { randomUUID } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export interface GameChatMessage {
  id: string;
  gameId: string;
  authorId: string;
  authorNickname: string;
  text: string;
  createdAt: string;
}

interface StoredGameChat {
  gameId: string;
  messages: GameChatMessage[];
  readAtByPlayer: Record<string, string | null>;
}

const chatsFile = getDataFilePath("game-chats.json");

async function loadChats(): Promise<StoredGameChat[]> {
  try {
    const content = await readFile(chatsFile, "utf8");
    const chats: unknown = JSON.parse(content);
    if (!Array.isArray(chats)) {
      throw new Error("Некорректный файл чатов партий.");
    }
    return chats as StoredGameChat[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function saveChats(chats: StoredGameChat[]): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  await writeJsonAtomically(chatsFile, chats);
}

function getOrCreateChat(chats: StoredGameChat[], gameId: string): StoredGameChat {
  let chat = chats.find(item => item.gameId === gameId);
  if (!chat) {
    chat = { gameId, messages: [], readAtByPlayer: {} };
    chats.push(chat);
  }
  chat.readAtByPlayer ??= {};
  return chat;
}

export async function getGameChat(gameId: string, playerId: string): Promise<{
  messages: GameChatMessage[];
  unreadCount: number;
}> {
  return withFileLock(chatsFile, async () => {
    const chats = await loadChats();
    const chat = getOrCreateChat(chats, gameId);
    chat.readAtByPlayer[playerId] = new Date().toISOString();
    await saveChats(chats);
    return { messages: [...chat.messages], unreadCount: 0 };
  });
}

export async function appendGameChatMessage(
  gameId: string,
  authorId: string,
  authorNickname: string,
  text: string
): Promise<GameChatMessage[]> {
  return withFileLock(chatsFile, async () => {
    const chats = await loadChats();
    const chat = getOrCreateChat(chats, gameId);
    chat.messages.push({
      id: randomUUID(),
      gameId,
      authorId,
      authorNickname,
      text,
      createdAt: new Date().toISOString()
    });
    // Ограничиваем историю партии последними 500 сообщениями,
    // чтобы файл чатов не рос бесконечно и не замедлял каждый запрос.
    chat.messages = chat.messages.slice(-500);
    await saveChats(chats);
    return [...chat.messages];
  });
}

export async function deleteGameChat(gameId: string): Promise<void> {
  await withFileLock(chatsFile, async () => {
    const chats = await loadChats();
    const remaining = chats.filter(chat => chat.gameId !== gameId);
    if (remaining.length !== chats.length) {
      await saveChats(remaining);
    }
  });
}

export async function markGameChatRead(
  gameId: string,
  playerId: string
): Promise<{ messages: GameChatMessage[]; unreadCount: number }> {
  return getGameChat(gameId, playerId);
}

export async function getGameChatForPlayer(
  gameId: string,
  playerId: string
): Promise<{ messages: GameChatMessage[]; unreadCount: number }> {
  return withFileLock(chatsFile, async () => {
    const chats = await loadChats();
    const chat = chats.find(item => item.gameId === gameId);
    if (!chat) return { messages: [], unreadCount: 0 };
    const readAt = chat.readAtByPlayer?.[playerId] ?? null;
    const readTime = readAt ? Date.parse(readAt) : 0;
    const unreadCount = chat.messages.filter(message =>
      message.authorId !== playerId &&
      Date.parse(message.createdAt) > readTime
    ).length;
    return { messages: [...chat.messages], unreadCount };
  });
}


export async function getGameChatUnreadCountsForPlayer(
  gameIds: string[],
  playerId: string
): Promise<Map<string, number>> {
  return withFileLock(chatsFile, async () => {
    const requestedIds = new Set(gameIds);
    const unreadByGame = new Map<string, number>(
      gameIds.map(gameId => [gameId, 0])
    );
    if (requestedIds.size === 0) return unreadByGame;

    const chats = await loadChats();
    for (const chat of chats) {
      if (!requestedIds.has(chat.gameId)) continue;
      const readAt = chat.readAtByPlayer?.[playerId] ?? null;
      const readTime = readAt ? Date.parse(readAt) : 0;
      const unreadCount = chat.messages.filter(message =>
        message.authorId !== playerId &&
        Date.parse(message.createdAt) > readTime
      ).length;
      unreadByGame.set(chat.gameId, unreadCount);
    }
    return unreadByGame;
  });
}


export interface GlobalChatMessage {
  id: string;
  authorId: string;
  authorNickname: string;
  text: string;
  createdAt: string;
}

const globalChatFile = getDataFilePath("global-chat.json");

async function loadGlobalChat(): Promise<GlobalChatMessage[]> {
  try {
    const content = await readFile(globalChatFile, "utf8");
    const messages: unknown = JSON.parse(content);
    if (!Array.isArray(messages)) {
      throw new Error("Некорректный файл общего чата.");
    }
    return messages as GlobalChatMessage[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function saveGlobalChat(messages: GlobalChatMessage[]): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  await writeJsonAtomically(globalChatFile, messages);
}

export async function getGlobalChat(): Promise<GlobalChatMessage[]> {
  return withFileLock(globalChatFile, async () => {
    const messages = await loadGlobalChat();
    return [...messages];
  });
}

export async function appendGlobalChatMessage(
  authorId: string,
  authorNickname: string,
  text: string
): Promise<GlobalChatMessage[]> {
  return withFileLock(globalChatFile, async () => {
    const messages = await loadGlobalChat();
    messages.push({
      id: randomUUID(),
      authorId,
      authorNickname,
      text,
      createdAt: new Date().toISOString()
    });
    // Ограничиваем размер общей переписки последними 500 сообщениями.
    const retained = messages.slice(-500);
    await saveGlobalChat(retained);
    return [...retained];
  });
}
