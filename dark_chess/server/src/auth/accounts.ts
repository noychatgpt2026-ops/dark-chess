
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as bcrypt from "bcryptjs";

import { getDataFilePath } from "../storage/dataDirectory";
import { getPendingAccountDeletionIds, isAccountDeletionPending } from "./accountDeletion";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";

export interface Account {
  id: string;
  login: string;
  passwordHash: string;
  createdAt: string;
  consent?: {
    termsVersion: string;
    privacyPolicyVersion: string;
    acceptedAt: string;
  };
}

export interface RegistrationConsent {
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
  termsVersion: string;
  privacyPolicyVersion: string;
}

export const CURRENT_TERMS_VERSION = "1.0";
export const CURRENT_PRIVACY_POLICY_VERSION = "1.0";

const accountsFile = getDataFilePath("accounts.json");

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
    consent.acceptedPrivacy !== true ||
    consent.termsVersion !== CURRENT_TERMS_VERSION ||
    consent.privacyPolicyVersion !== CURRENT_PRIVACY_POLICY_VERSION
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

    const account: Account = {
      id: randomUUID(),
      login: normalizedLogin,
      passwordHash,
      createdAt: new Date().toISOString(),
      consent: {
        termsVersion: consent.termsVersion,
        privacyPolicyVersion: consent.privacyPolicyVersion,
        acceptedAt: new Date().toISOString()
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
