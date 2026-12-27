import {
  getModerationReports,
  setModerationReportStatus,
  removeReportedMessage,
  setChatPostingSuspended
} from "./moderation";

function print(value: unknown): void {
  // JSON.stringify escapes terminal control characters in user-submitted text.
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

async function main(): Promise<void> {
  const [command, reportId] = process.argv.slice(2);

  if (command === "list") {
    const reports = await getModerationReports();
    print({
      total: reports.length,
      new: reports.filter(report => report.status === "new").length,
      reports
    });
    return;
  }

  if ((command === "review" || command === "dismiss") && reportId) {
    const status = command === "review" ? "reviewed" : "dismissed";
    const updated = await setModerationReportStatus(reportId, status);
    if (!updated) {
      process.stderr.write("Жалоба не найдена.\n");
      process.exitCode = 1;
      return;
    }
    print({ success: true, reportId, status });
    return;
  }

  if (command === "remove-message" && reportId) {
    const result = await removeReportedMessage(reportId);
    if (!result.success || !result.removed) {
      process.stderr.write("Жалоба или исходное сообщение не найдены.\n");
      process.exitCode = 1;
      return;
    }
    print({ success: true, reportId, messageRemoved: true, status: "reviewed" });
    return;
  }

  if ((command === "suspend-chat" || command === "unsuspend-chat") && reportId) {
    const suspended = command === "suspend-chat";
    const updated = await setChatPostingSuspended(reportId, suspended);
    if (!updated) {
      process.stderr.write("Не удалось изменить ограничение для указанного пользователя.\n");
      process.exitCode = 1;
      return;
    }
    print({ success: true, userId: reportId, chatPostingSuspended: suspended });
    return;
  }

  process.stderr.write(
    "Использование:\n" +
    "  npx tsx server/src/social/moderation-admin.ts list\n" +
    "  npx tsx server/src/social/moderation-admin.ts review <reportId>\n" +
    "  npx tsx server/src/social/moderation-admin.ts dismiss <reportId>\n" +
    "  npx tsx server/src/social/moderation-admin.ts remove-message <reportId>\n" +
    "  npx tsx server/src/social/moderation-admin.ts suspend-chat <userId>\n" +
    "  npx tsx server/src/social/moderation-admin.ts unsuspend-chat <userId>\n"
  );
  process.exitCode = 2;
}

main().catch(error => {
  process.stderr.write(String(error) + "\n");
  process.exitCode = 1;
});
