import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeWindowsDisplayPath } from "../src/utils/displayPath.ts";

test("strips the Windows extended-length prefix from drive paths for display", () => {
  assert.equal(
    sanitizeWindowsDisplayPath("\\\\?\\C:\\Users\\Reader\\Shihab"),
    "C:\\Users\\Reader\\Shihab"
  );
});

test("converts extended UNC paths to normal network paths for display", () => {
  assert.equal(
    sanitizeWindowsDisplayPath("\\\\?\\UNC\\server\\share\\Shihab"),
    "\\\\server\\share\\Shihab"
  );
});

test("leaves normal paths unchanged and handles missing values", () => {
  assert.equal(sanitizeWindowsDisplayPath("D:\\Study\\Shihab"), "D:\\Study\\Shihab");
  assert.equal(sanitizeWindowsDisplayPath(""), "");
  assert.equal(sanitizeWindowsDisplayPath(null), "");
  assert.equal(sanitizeWindowsDisplayPath(undefined), "");
});
