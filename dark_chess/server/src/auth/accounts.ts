
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import * as bcrypt from "bcryptjs";

export interface Account {
  id: string;
  login: string;
  passwordHash: string;
  createdAt: string;
}

const dataDirectory = join(process.cwd(), "data");
const accountsFile = join(dataDirectory, "accounts.json");

async function loadAccounts(): Promise<Account[]> {
  await mkdir(dataDirectory, { recursive: true });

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
  await mkdir(dataDirectory, { recursive: true });

  const temporaryFile = accountsFile + ".tmp";

  await writeFile(
    temporaryFile,
    JSON.stringify(accounts, null, 2),
    "utf8"
  );

  const { rename } = await import("node:fs/promises");
  await rename(temporaryFile, accountsFile);
}

function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

export async function registerAccount(
  login: string,
  password: string
): Promise<{ success: boolean; message: string; account?: Account }> {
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
    passwordHash: await bcrypt.hash(password, 12),
    createdAt: new Date().toISOString()
  };

  accounts.push(account);
  await saveAccounts(accounts);

  return {
    success: true,
    message: "Аккаунт успешно создан.",
    account
  };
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

  if (!account) {
    return null;
  }

  const valid = await bcrypt.compare(password, account.passwordHash);

  return valid ? account : null;
}

export async function getAccountById(
  userId: string
): Promise<Account | null> {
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

  return accounts.find(
    account => account.login === normalized
  ) ?? null;
}