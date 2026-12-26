import {
  getModerationReports,
  setModerationReportStatus
} from "./moderation";

function print(value: unknown): void {
  // JSON.stringify escapes terminal control characters in user-submitted text.
  process.stdout.write(JSON.stringify(value, null, 2) + "\\n");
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
      process.stderr.write("Жалоба не найдена.\\n");
      process.exitCode = 1;
      return;
    }
    print({ success: true, reportId, status });
    return;
  }

  process.stderr.write(
    "Использование:\\n" +
    "  npx tsx server/src/social/moderation-admin.ts list\\n" +
    "  npx tsx server/src/social/moderation-admin.ts review <reportId>\\n" +
    "  npx tsx server/src/social/moderation-admin.ts dismiss <reportId>\\n"
  );
  process.exitCode = 2;
}

main().catch(error => {
  process.stderr.write(String(error) + "\\n");
  process.exitCode = 1;
});
