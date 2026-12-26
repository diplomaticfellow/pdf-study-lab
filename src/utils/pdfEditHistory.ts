export interface PDFEditSnapshot<TPin = unknown, TMark = unknown> {
  pins: TPin[];
  marks: TMark[];
}

export interface PDFEditHistory<TPin = unknown, TMark = unknown> {
  past: PDFEditSnapshot<TPin, TMark>[];
  future: PDFEditSnapshot<TPin, TMark>[];
  present: PDFEditSnapshot<TPin, TMark> | null;
  lastChangeKind: "text-content" | "discrete" | null;
  lastChangeAt: number;
}

export type PDFEditRecordResult = "initialized" | "unchanged" | "recorded" | "grouped";

function cloneSnapshot<TPin, TMark>(snapshot: PDFEditSnapshot<TPin, TMark>): PDFEditSnapshot<TPin, TMark> {
  // Pins and marks are updated immutably by the workspace. Holding the existing
  // arrays avoids duplicating large embedded image data URLs in each history entry.
  return { pins: snapshot.pins, marks: snapshot.marks };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function sameArrayItems<T>(previous: readonly T[], next: readonly T[]): boolean {
  return previous.length === next.length && previous.every((item, index) => item === next[index]);
}

/** Consecutive keystrokes in one text annotation become one undoable edit. */
export function isTextContentOnlyChange(previous: PDFEditSnapshot, next: PDFEditSnapshot): boolean {
  if (!sameArrayItems(previous.pins, next.pins)) return false;
  if (previous.marks.length !== next.marks.length) return false;

  const previousById = new Map(previous.marks.map(mark => [isRecord(mark) ? mark.id : undefined, mark]));
  let changedMarks = 0;
  for (const nextMark of next.marks) {
    if (!isRecord(nextMark) || typeof nextMark.id !== "string") return false;
    const previousMark = previousById.get(nextMark.id);
    if (!isRecord(previousMark) || previousMark.type !== "text" || nextMark.type !== "text") return false;
    if (previousMark === nextMark) continue;
    const stripText = (mark: Record<string, unknown>) => {
      const { text: _text, textHtml: _textHtml, updatedAt: _updatedAt, ...rest } = mark;
      return rest;
    };
    if (JSON.stringify(stripText(previousMark)) !== JSON.stringify(stripText(nextMark))) return false;
    changedMarks += 1;
    if (changedMarks > 1) return false;
  }
  return changedMarks === 1;
}

export function createPDFEditHistory<TPin = unknown, TMark = unknown>(): PDFEditHistory<TPin, TMark> {
  return { past: [], future: [], present: null, lastChangeKind: null, lastChangeAt: 0 };
}

export function recordPDFEdit<TPin, TMark>(
  history: PDFEditHistory<TPin, TMark>,
  next: PDFEditSnapshot<TPin, TMark>,
  now = Date.now(),
  maxEntries = 50
): PDFEditRecordResult {
  const snapshot = cloneSnapshot(next);
  if (!history.present) {
    history.present = snapshot;
    return "initialized";
  }
  if (sameArrayItems(history.present.pins, snapshot.pins) && sameArrayItems(history.present.marks, snapshot.marks)) return "unchanged";

  const isTextEdit = isTextContentOnlyChange(
    history.present as PDFEditSnapshot,
    snapshot as PDFEditSnapshot
  );
  const shouldGroupText = isTextEdit && history.lastChangeKind === "text-content"
    && now - history.lastChangeAt <= 1000;

  if (!shouldGroupText) {
    history.past.push(history.present);
    if (history.past.length > maxEntries) history.past.shift();
  }

  history.future = [];
  history.present = snapshot;
  history.lastChangeKind = isTextEdit ? "text-content" : "discrete";
  history.lastChangeAt = now;
  return shouldGroupText ? "grouped" : "recorded";
}

export function undoPDFEdit<TPin, TMark>(
  history: PDFEditHistory<TPin, TMark>
): PDFEditSnapshot<TPin, TMark> | null {
  if (!history.present || history.past.length === 0) return null;
  history.future.push(history.present);
  history.present = history.past.pop()!;
  history.lastChangeKind = null;
  history.lastChangeAt = 0;
  return cloneSnapshot(history.present);
}

export function redoPDFEdit<TPin, TMark>(
  history: PDFEditHistory<TPin, TMark>
): PDFEditSnapshot<TPin, TMark> | null {
  if (!history.present || history.future.length === 0) return null;
  history.past.push(history.present);
  history.present = history.future.pop()!;
  history.lastChangeKind = null;
  history.lastChangeAt = 0;
  return cloneSnapshot(history.present);
}
