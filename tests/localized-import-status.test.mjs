import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("import, backup and damaged-study status messages are localized in English and Arabic", async () => {
  const app = await read("src/App.tsx");
  const preferences = await read("src/utils/preferences.ts");
  const keys = [
    "readingPdfDocument","savingOriginalPdf","addingPdfToBackup","savingRestoredPdf",
    "restoringPdfProgress","libraryStudyDataWarning","preparingCompatibilityCopy","preparingPdfPage",
    "compatibilityCopyReady","importedPdfSummary","readingPdfStage","savingOriginalPdfStage",
    "pdfImportFailure","partialPdfImportFailure","noPdfImportFailure","backupExportSuccess",
    "backupDownloaded","backupExportCancelled","backupExportFailure","backupRestoreSuccess",
    "backupRestoreFailure","backupRollbackWarning","unknownError"
  ];
  for (const key of keys) {
    const count = (preferences.match(new RegExp("\\b" + key + ":", "g")) || []).length;
    assert.equal(count, 2, key + " must have English and Arabic strings");
  }
  assert.ok(app.includes('t("unfiledCount")'));
  assert.ok(app.includes('t("backupRestoreFailure")'));
  assert.ok(app.includes('t("importedPdfSummary")'));
  assert.ok(app.includes('t("bookStudyDataCouldNotLoad")'));
  assert.ok(app.includes("metadata.warnings"));
  assert.equal(app.includes("Unfiled ("), false);
});
