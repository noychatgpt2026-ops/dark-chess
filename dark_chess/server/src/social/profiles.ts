
import { readFile, mkdir } from "node:fs/promises";
import type { Account } from "../auth/accounts";
import { dataDirectory, getDataFilePath } from "../storage/dataDirectory";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export interface NicknameChange {
  oldNickname: string;
  newNickname: string;
  changedAt: string;
}

export interface Profile {
  userId: string;
  nickname: string;
  avatar: string | null;
  createdAt: string;
  nicknameHistory: NicknameChange[];
  notificationsEnabled: boolean;
}

const profilesFile = getDataFilePath("profiles.json");

let mutationQueue: Promise<void> = Promise.resolve();

function withMutationLock<T>(
  operation: () => Promise<T>
): Promise<T> {
  const result = mutationQueue.then(operation, operation);

  mutationQueue = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}

async function loadProfiles(): Promise<Profile[]> {
  await mkdir(dataDirectory, { recursive: true });

  try {
    const content = await readFile(profilesFile, "utf8");
    const profiles: unknown = JSON.parse(content);

    if (!Array.isArray(profiles)) {
      throw new Error("Некорректный файл профилей.");
    }

    return profiles.map(profile => ({
      ...profile,
      // Старые профили получают безопасное значение по умолчанию: выключено.
      notificationsEnabled: profile.notificationsEnabled === true
    })) as Profile[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveProfiles(profiles: Profile[]): Promise<void> {
  await writeJsonAtomically(profilesFile, profiles);
}

function normalizeNickname(nickname: string): string {
  return nickname.trim().toLowerCase();
}

function isValidNickname(nickname: string): boolean {
  return (
    nickname.length >= 2 &&
    nickname.length <= 24 &&
    /^[\p{L}\p{N}_ -]+$/u.test(nickname)
  );
}

export async function getOrCreateProfile(
  account: Account
): Promise<Profile> {
  return withMutationLock(() =>
    withFileLock(profilesFile, async () => {
      const profiles = await loadProfiles();

      const existing = profiles.find(
        profile => profile.userId === account.id
      );

      if (existing) {
        return existing;
      }

      const usedNicknames = new Set(
        profiles.map(profile => normalizeNickname(profile.nickname))
      );

      const baseNickname = account.login.slice(0, 20);
      let nickname = baseNickname;
      let suffix = 2;

      while (usedNicknames.has(normalizeNickname(nickname))) {
        const ending = `_${suffix}`;
        nickname = baseNickname.slice(0, 24 - ending.length) + ending;
        suffix++;
      }

      const profile: Profile = {
        userId: account.id,
        nickname,
        avatar: null,
        createdAt: account.createdAt,
        nicknameHistory: [],
        notificationsEnabled: false
      };

      profiles.push(profile);
      await saveProfiles(profiles);

      return profile;
    })
  );
}

/** Возвращает единый снимок профилей для массовых серверных рассылок. */
export async function getAllProfiles(): Promise<Profile[]> {
  return loadProfiles();
}

export async function getProfile(
  userId: string
): Promise<Profile | null> {
  const profiles = await loadProfiles();

  return profiles.find(
    profile => profile.userId === userId
  ) ?? null;
}

export async function changeNickname(
  userId: string,
  newNickname: string
): Promise<{ success: boolean; message: string; profile?: Profile }> {
  return withMutationLock(() =>
    withFileLock(profilesFile, async () => {
      const nickname = newNickname.trim();

      if (!isValidNickname(nickname)) {
        return {
          success: false,
          message: "Никнейм должен содержать 2–24 символа: буквы, цифры, пробел, _ или -."
        };
      }

      const profiles = await loadProfiles();

      const profile = profiles.find(
        item => item.userId === userId
      );

      if (!profile) {
        return {
          success: false,
          message: "Профиль не найден."
        };
      }

      if (
        normalizeNickname(profile.nickname) ===
        normalizeNickname(nickname)
      ) {
        return {
          success: false,
          message: "Этот никнейм уже установлен."
        };
      }

      const nicknameTaken = profiles.some(
        item =>
          item.userId !== userId &&
          normalizeNickname(item.nickname) ===
            normalizeNickname(nickname)
      );

      if (nicknameTaken) {
        return {
          success: false,
          message: "Этот никнейм уже занят другим игроком."
        };
      }

      profile.nicknameHistory.push({
        oldNickname: profile.nickname,
        newNickname: nickname,
        changedAt: new Date().toISOString()
      });

      profile.nickname = nickname;

      await saveProfiles(profiles);

      return {
        success: true,
        message: "Никнейм успешно изменён.",
        profile
      };
    })
  );
}


export async function changeAvatar(
  userId: string,
  avatar: string | null
): Promise<{ success: boolean; message: string; profile?: Profile }> {
  return withMutationLock(() =>
    withFileLock(profilesFile, async () => {
      const profiles = await loadProfiles();
      const profile = profiles.find(item => item.userId === userId);
      if (!profile) {
        return { success: false, message: "Профиль не найден." };
      }
      profile.avatar = avatar;
      await saveProfiles(profiles);
      return {
        success: true,
        message: "Аватар обновлён.",
        profile
      };
    })
  );
}

export async function setProfileNotificationsEnabled(
  userId: string,
  enabled: boolean
): Promise<{ success: boolean; message: string; profile?: Profile }> {
  return withMutationLock(() =>
    withFileLock(profilesFile, async () => {
      const profiles = await loadProfiles();
      const profile = profiles.find(item => item.userId === userId);
      if (!profile) {
        return { success: false, message: "Профиль не найден." };
      }

      profile.notificationsEnabled = enabled;
      await saveProfiles(profiles);
      return {
        success: true,
        message: "Настройки уведомлений сохранены.",
        profile
      };
    })
  );
}

