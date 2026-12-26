import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("desktop backup export streams bounded binary chunks instead of serializing the full archive as JSON numbers", async () => {
  const native = await read("src/utils/nativeLibrary.ts");
  assert.ok(native.includes('invoke<string>("begin_study_backup"'));
  assert.ok(native.includes('invoke<void>("write_study_backup_chunk", bytes'));
  assert.ok(native.includes('"x-backup-offset": String(offset)'));
  assert.ok(native.includes("blob.slice(offset, Math.min(blob.size, offset + PDF_TRANSFER_CHUNK_SIZE))"));
  assert.ok(native.includes('invoke<void>("finish_study_backup"'));
  assert.ok(native.includes('invoke<void>("cancel_study_backup"'));
  assert.equal(native.includes("Array.from(new Uint8Array(await blob.arrayBuffer()))"), false);
});
