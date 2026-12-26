export interface StudyPin {
  id: string;
  type: "pin";
  page: number;
  x: number;
  y: number;
  color: string;
  number: number;
  noteTitle: string;
  noteContent: string;
  createdAt: number;
  updatedAt: number;
}

export interface PinSearchResult {
  fileId: string;
  fileName: string;
  pin: StudyPin;
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/\u0640/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ک/g, "ك")
    .replace(/ی/g, "ي")
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function nextPinNumber(pins: readonly Pick<StudyPin, "number">[]): number {
  return pins.reduce((highest, pin) => Math.max(highest, Number.isFinite(pin.number) ? pin.number : 0), 0) + 1;
}

/** Order a document's numbered pins for the revision guide's reading list. */
export function sortPinsForRevisionGuide(pins: readonly StudyPin[]): StudyPin[] {
  return [...pins].sort((a, b) => a.page - b.page || a.number - b.number);
}

export function searchPinNotes(
  files: readonly { id: string; name: string }[],
  pinsByFile: Readonly<Record<string, readonly StudyPin[]>>,
  query: string
): PinSearchResult[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return [];

  return files.flatMap(file =>
    (pinsByFile[file.id] ?? [])
      .filter(pin => normalizeSearchText(
        [pin.number, pin.noteTitle, pin.noteContent].join(" ")
      ).includes(normalizedQuery))
      .map(pin => ({ fileId: file.id, fileName: file.name, pin }))
  ).sort((a, b) => a.fileName.localeCompare(b.fileName) || a.pin.number - b.pin.number);
}
