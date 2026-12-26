import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

async function run(): Promise<void> {
  const previousDirectory = process.env.DARK_CHESS_DATA_DIR;
  const root = await mkdtemp(join(tmpdir(), "dark-chess-consent-"));
  const data = join(root, "data");
  process.env.DARK_CHESS_DATA_DIR = data;

  try {
    await mkdir(data, { recursive: true });
    const accounts = await import("./accounts");
    const noConsent = await accounts.registerAccount("no_consent", "password123", {
      acceptedTerms: false,
      acceptedPrivacy: false,
      termsVersion: "1.0",
      privacyPolicyVersion: "1.0"
    });
    assert(!noConsent.success, "Регистрация без согласия отклоняется");

    const wrongVersion = await accounts.registerAccount("wrong_version", "password123", {
      acceptedTerms: true,
      acceptedPrivacy: true,
      termsVersion: "0.9",
      privacyPolicyVersion: "1.0"
    });
    assert(!wrongVersion.success, "Устаревшая версия документа отклоняется");

    const result = await accounts.registerAccount("consent_user", "password123", {
      acceptedTerms: true,
      acceptedPrivacy: true,
      termsVersion: accounts.CURRENT_TERMS_VERSION,
      privacyPolicyVersion: accounts.CURRENT_PRIVACY_POLICY_VERSION
    });
    assert(result.success && !!result.account, "Регистрация с действующими согласиями проходит");

    const stored = JSON.parse(await readFile(join(data, "accounts.json"), "utf8"));
    const consent = stored[0]?.consent;
    assert(consent?.termsVersion === "1.0" && consent?.privacyPolicyVersion === "1.0", "Версии документов сохранены в записи аккаунта");
    assert(typeof consent?.acceptedAt === "string" && !Number.isNaN(Date.parse(consent.acceptedAt)), "Время принятия устанавливает сервер");

    const deletion = await import("./accountDeletion");
    await deletion.deleteAccountData(result.account!.id);
    const afterDeletion = JSON.parse(await readFile(join(data, "accounts.json"), "utf8"));
    assert(afterDeletion.length === 0, "При удалении аккаунта удаляется и запись согласия");
    console.log("\nВсе тесты согласия пройдены.");
  } finally {
    if (previousDirectory === undefined) delete process.env.DARK_CHESS_DATA_DIR;
    else process.env.DARK_CHESS_DATA_DIR = previousDirectory;
    await rm(root, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
