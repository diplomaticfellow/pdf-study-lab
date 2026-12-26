/**
 * Shortens Windows extended-length path prefixes for visible labels only.
 * The original path must always be passed to native file I/O unchanged.
 */
export function sanitizeWindowsDisplayPath(path: string | null | undefined): string {
  if (!path) return "";
  const extendedUncPrefix = "\\\\?\\UNC\\";
  if (path.startsWith(extendedUncPrefix)) {
    return "\\\\" + path.slice(extendedUncPrefix.length);
  }
  const extendedPathPrefix = "\\\\?\\";
  if (path.startsWith(extendedPathPrefix)) {
    return path.slice(extendedPathPrefix.length);
  }
  return path;
}
