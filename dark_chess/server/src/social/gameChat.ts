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
  playerId: string,
  excludedAuthorIds: string[] = []
): Promise<{ messages: GameChatMessage[]; unreadCount: number }> {
  return withFileLock(chatsFile, async () => {
    const chats = await loadChats();
    const chat = chats.find(item => item.gameId === gameId);
    if (!chat) return { messages: [], unreadCount: 0 };
    const readAt = chat.readAtByPlayer?.[playerId] ?? null;
    const readTime = readAt ? Date.parse(readAt) : 0;
    const excluded = new Set(excludedAuthorIds);
    const unreadCount = chat.messages.filter(message =>
      message.authorId !== playerId &&
      !excluded.has(message.authorId) &&
      Date.parse(message.createdAt) > readTime
    ).length;
    return { messages: [...chat.messages], unreadCount };
  });
}


export async function getGameChatUnreadCountsForPlayer(
  gameIds: string[],
  playerId: string,
  excludedAuthorIds: string[] = []
): Promise<Map<string, number>> {
  return withFileLock(chatsFile, async () => {
    const requestedIds = new Set(gameIds);
    const unreadByGame = new Map<string, number>(
      gameIds.map(gameId => [gameId, 0])
    );
    if (requestedIds.size === 0) return unreadByGame;

    const chats = await loadChats();
    const excluded = new Set(excludedAuthorIds);
    for (const chat of chats) {
      if (!requestedIds.has(chat.gameId)) continue;
      const readAt = chat.readAtByPlayer?.[playerId] ?? null;
      const readTime = readAt ? Date.parse(readAt) : 0;
      const unreadCount = chat.messages.filter(message =>
        message.authorId !== playerId &&
        !excluded.has(message.authorId) &&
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


const globalChatReadFile = getDataFilePath("global-chat-read-state.json");

type GlobalChatReadState = Record<string, string>;

async function loadGlobalChatReadState(): Promise<GlobalChatReadState> {
  try {
    const content = await readFile(globalChatReadFile, "utf8");
    const state: unknown = JSON.parse(content);
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      throw new Error("Некорректный файл состояния прочтения общего чата.");
    }
    return state as GlobalChatReadState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

async function saveGlobalChatReadState(state: GlobalChatReadState): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  await writeJsonAtomically(globalChatReadFile, state);
}

// Открытие общего чата фиксирует момент прочтения для конкретного пользователя.
export async function getGlobalChatForPlayer(playerId: string): Promise<{
  messages: GlobalChatMessage[];
  unreadCount: number;
}> {
  return withFileLock(globalChatFile, async () => {
    const messages = await loadGlobalChat();
    const readState = await loadGlobalChatReadState();
    readState[playerId] = new Date().toISOString();
    await saveGlobalChatReadState(readState);
    return { messages: [...messages], unreadCount: 0 };
  });
}

// Считаем только сообщения других пользователей, пришедшие после последнего прочтения.
export async function getGlobalChatUnreadCountForPlayer(
  playerId: string,
  excludedAuthorIds: string[] = []
): Promise<number> {
  return withFileLock(globalChatFile, async () => {
    const [messages, readState] = await Promise.all([
      loadGlobalChat(),
      loadGlobalChatReadState()
    ]);
    const readTime = Date.parse(readState[playerId] ?? "") || 0;
    const excluded = new Set(excludedAuthorIds);
    return messages.filter(message =>
      message.authorId !== playerId &&
      !excluded.has(message.authorId) &&
      Date.parse(message.createdAt) > readTime
    ).length;
  });
}

// Сообщения, пришедшие пока экран общего чата открыт, сразу отмечаются прочитанными.
export async function markGlobalChatRead(playerId: string): Promise<void> {
  await withFileLock(globalChatFile, async () => {
    const readState = await loadGlobalChatReadState();
    readState[playerId] = new Date().toISOString();
    await saveGlobalChatReadState(readState);
  });
}
