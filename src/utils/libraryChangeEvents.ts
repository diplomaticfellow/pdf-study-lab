export const LOCAL_LIBRARY_CHANGED_EVENT = "shihab:local-library-changed";

/** Notify the desktop workspace after a durable local-library write succeeds. */
export function notifyLocalLibraryChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(LOCAL_LIBRARY_CHANGED_EVENT));
}
