
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as bcrypt from "bcryptjs";

import { getDataFilePath } from "../storage/dataDirectory";
import { getPendingAccountDeletionIds, isAccountDeletionPending, markAccountDeletionPending } from "./accountDeletion";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export interface Account {
  id: string;
  login: string;
  passwordHash: string;
  createdAt: string;
  lastActivityAt?: string;
  consent?: {
    termsVersion: string;
    privacyPolicyVersion: string;
    personalDataConsentVersion: string;
    acceptedAt: string;
    termsAcceptedAt?: string;
    personalDataConsentAcceptedAt?: string;
    privacyPolicyAcceptedAt?: string;
  };
}

export interface RegistrationConsent {
  acceptedTerms: boolean;
  acceptedPersonalDataConsent: boolean;
  termsVersion: string;
  privacyPolicyVersion: string;
  personalDataConsentVersion: string;
}

export const CURRENT_TERMS_VERSION = "1.0";
export const CURRENT_PRIVACY_POLICY_VERSION = "1.0";
export const CURRENT_PERSONAL_DATA_CONSENT_VERSION = "1.0";

const accountsFile = getDataFilePath("accounts.json");
const ACTIVITY_WRITE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const lastActivityWriteAt = new Map<string, number>();

async function loadAccounts(): Promise<Account[]> {
  try {
    const content = await readFile(accountsFile, "utf8");
    const accounts: unknown = JSON.parse(content);

    if (!Array.isArray(accounts)) {
      throw new Error("Некорректный файл аккаунтов.");
    }

    return accounts as Account[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveAccounts(accounts: Account[]): Promise<void> {
  await writeJsonAtomically(accountsFile, accounts);
}

function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

export async function registerAccount(
  login: string,
  password: string,
  consent?: RegistrationConsent
): Promise<{ success: boolean; message: string; account?: Account }> {
  if (
    !consent ||
    consent.acceptedTerms !== true ||
    consent.acceptedPersonalDataConsent !== true ||
    consent.termsVersion !== CURRENT_TERMS_VERSION ||
    consent.privacyPolicyVersion !== CURRENT_PRIVACY_POLICY_VERSION ||
    consent.personalDataConsentVersion !== CURRENT_PERSONAL_DATA_CONSENT_VERSION
  ) {
    return {
      success: false,
      message: "Для регистрации необходимо принять действующие правила и политику конфиденциальности."
    };
  }

  const normalizedLogin = normalizeLogin(login);

  if (!/^[a-zA-Z0-9_]{3,20}$/.test(normalizedLogin)) {
    return {
      success: false,
      message: "Логин должен содержать 3–20 символов: латинские буквы, цифры или _."
    };
  }

  if (
    typeof password !== "string" ||
    password.length < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return {
      success: false,
      message: "Пароль должен содержать не менее 8 символов и не более 72 байт."
    };
  }

  const passwordHash = await bcrypt.hash(password, 12);

  return withFileLock(accountsFile, async () => {
    const accounts = await loadAccounts();

    if (accounts.some(account => account.login === normalizedLogin)) {
      return {
        success: false,
        message: "Этот логин уже занят."
      };
    }

    const createdAt = new Date().toISOString();
    const consentAcceptedAt = new Date().toISOString();
    const account: Account = {
      id: randomUUID(),
      login: normalizedLogin,
      passwordHash,
      createdAt,
      lastActivityAt: createdAt,
      consent: {
        termsVersion: consent.termsVersion,
        privacyPolicyVersion: consent.privacyPolicyVersion,
        personalDataConsentVersion: consent.personalDataConsentVersion,
        acceptedAt: consentAcceptedAt,
        termsAcceptedAt: consentAcceptedAt,
        personalDataConsentAcceptedAt: consentAcceptedAt
      }
    };

    accounts.push(account);
    await saveAccounts(accounts);

    return {
      success: true,
      message: "Аккаунт успешно создан.",
      account
    };
  });
}

/**
 * Backfills legacy accounts once when activity tracking is introduced.
 * Existing users receive a fresh two-year grace period because their historical
 * activity cannot be reconstructed reliably from the old account records.
 */
/** Persist a separately confirmed, current pair of legal documents for an existing account. */
export async function acceptCurrentAccountDocuments(
  userId: string,
  consent: RegistrationConsent
): Promise<{ success: boolean; message: string }> {
  if (
    !userId ||
    consent.acceptedTerms !== true ||
    consent.acceptedPersonalDataConsent !== true ||
    consent.termsVersion !== CURRENT_TERMS_VERSION ||
    consent.privacyPolicyVersion !== CURRENT_PRIVACY_POLICY_VERSION ||
    consent.personalDataConsentVersion !== CURRENT_PERSONAL_DATA_CONSENT_VERSION
  ) {
    return { success: false, message: "Необходимо отдельно принять действующие документы." };
  }

  return withFileLock(accountsFile, async () => {
    if (await isAccountDeletionPending(userId)) {
      return { success: false, message: "Аккаунт находится в процессе удаления." };
    }
    const accounts = await loadAccounts();
    const account = accounts.find(item => item.id === userId);
    if (!account) return { success: false, message: "Аккаунт не найден." };

    const acceptedAt = new Date().toISOString();
    account.consent = {
      termsVersion: consent.termsVersion,
      privacyPolicyVersion: consent.privacyPolicyVersion,
      personalDataConsentVersion: consent.personalDataConsentVersion,
      acceptedAt,
      termsAcceptedAt: acceptedAt,
      personalDataConsentAcceptedAt: acceptedAt
    };
    await saveAccounts(accounts);
    return { success: true, message: "Документы приняты." };
  });
}

export async function initializeAccountActivityTracking(): Promise<number> {
  return withFileLock(accountsFile, async () => {
    const accounts = await loadAccounts();
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    let updated = 0;

    for (const account of accounts) {
      const parsed = Date.parse(account.lastActivityAt ?? "");
      if (!Number.isFinite(parsed)) {
        account.lastActivityAt = nowIso;
        updated++;
      }
      const activityAt = Date.parse(account.lastActivityAt!);
      lastActivityWriteAt.set(account.id, Number.isFinite(activityAt) ? activityAt : now);
    }

    if (updated > 0) await saveAccounts(accounts);
    return updated;
  });
}

/** Update activity at most once per six hours, avoiding disk writes per message. */
export async function recordAccountActivity(userId: string): Promise<void> {
  if (!userId) return;
  const now = Date.now();
  const cachedAt = lastActivityWriteAt.get(userId) ?? 0;
  if (now - cachedAt < ACTIVITY_WRITE_INTERVAL_MS) return;

  // Record the event synchronously in memory before disk I/O. The WebSocket
  // dispatcher can persist it in the background without delaying a move.
  lastActivityWriteAt.set(userId, now);

  await withFileLock(accountsFile, async () => {
    if (await isAccountDeletionPending(userId)) {
      lastActivityWriteAt.delete(userId);
      return;
    }
    const accounts = await loadAccounts();
    const account = accounts.find(item => item.id === userId);
    if (!account) {
      lastActivityWriteAt.delete(userId);
      return;
    }

    const persistedAt = Date.parse(account.lastActivityAt ?? account.createdAt);
    if (Number.isFinite(persistedAt) && now - persistedAt < ACTIVITY_WRITE_INTERVAL_MS) {
      return;
    }

    account.lastActivityAt = new Date(now).toISOString();
    await saveAccounts(accounts);
  });
}

/** Remove stale in-memory activity metadata after an account is deleted. */
export function forgetAccountActivity(userId: string): void {
  lastActivityWriteAt.delete(userId);
}

export async function getInactiveAccountIds(cutoff: Date): Promise<string[]> {
  const cutoffMs = cutoff.getTime();
  const accounts = await getAllAccounts();
  return accounts
    .filter(account => {
      const activityAt = Date.parse(account.lastActivityAt ?? account.createdAt);
      return Number.isFinite(activityAt) && activityAt <= cutoffMs;
    })
    .map(account => account.id);
}

/**
 * Atomically re-check inactivity while holding the account store lock, then
 * write the deletion tombstone before releasing it. Activity updates use the
 * same lock, so a just-active account cannot be purged from a stale candidate list.
 */
export async function markAccountDeletionPendingIfInactive(
  userId: string,
  cutoff: Date
): Promise<boolean> {
  return withFileLock(accountsFile, async () => {
    const accounts = await loadAccounts();
    const account = accounts.find(item => item.id === userId);
    if (!account || await isAccountDeletionPending(userId)) return false;

    const activityAt = Date.parse(account.lastActivityAt ?? account.createdAt);
    const recentlySeenAt = lastActivityWriteAt.get(userId) ?? 0;
    if (
      !Number.isFinite(activityAt) ||
      activityAt > cutoff.getTime() ||
      recentlySeenAt > cutoff.getTime()
    ) return false;

    await markAccountDeletionPending(userId);
    return true;
  });
}

export async function loginAccount(
  login: string,
  password: string
): Promise<Account | null> {
  const normalizedLogin = normalizeLogin(login);
  const accounts = await loadAccounts();

  const account = accounts.find(
    item => item.login === normalizedLogin
  );

  if (!account || await isAccountDeletionPending(account.id)) {
    return null;
  }

  const valid = await bcrypt.compare(password, account.passwordHash);

  return valid ? account : null;
}

export async function getAllAccounts(): Promise<Account[]> {
  const [accounts, pendingIds] = await Promise.all([
    loadAccounts(),
    getPendingAccountDeletionIds()
  ]);
  return accounts.filter(account => !pendingIds.has(account.id));
}

export async function getAccountById(
  userId: string
): Promise<Account | null> {
  if (await isAccountDeletionPending(userId)) return null;
  const accounts = await loadAccounts();

  return accounts.find(
    account => account.id === userId
  ) ?? null;
}

export async function findAccountByLogin(
  login: string
): Promise<Account | null> {
  const normalized = normalizeLogin(login);
  const accounts = await loadAccounts();
  const account = accounts.find(item => item.login === normalized) ?? null;
  return account && !await isAccountDeletionPending(account.id) ? account : null;
}

export async function changeAccountPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; message: string }> {
  if (
    typeof newPassword !== "string" ||
    newPassword.length < 8 ||
    Buffer.byteLength(newPassword, "utf8") > 72
  ) {
    return {
      success: false,
      message: "Новый пароль должен содержать не менее 8 символов и не более 72 байт."
    };
  }

  return withFileLock(accountsFile, async () => {
    const accounts = await loadAccounts();
    const account = accounts.find(item => item.id === userId);

    if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
      return {
        success: false,
        message: "Текущий пароль указан неверно."
      };
    }

    if (await bcrypt.compare(newPassword, account.passwordHash)) {
      return {
        success: false,
        message: "Новый пароль должен отличаться от текущего."
      };
    }

    account.passwordHash = await bcrypt.hash(newPassword, 12);
    await saveAccounts(accounts);

    return {
      success: true,
      message: "Пароль успешно изменён."
    };
  });
}
