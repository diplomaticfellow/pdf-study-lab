export type PDFMarkSymbol = "tick" | "square" | "arrow" | "optional-arrow" | "star" | "memorise";

export interface PDFMark {
  id: string;
  page: number;
  type: "highlight" | "underline" | "bracket" | "symbol" | "text" | "image" | "crop";
  color: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  symbol?: PDFMarkSymbol;
  stars?: number;
  size?: number;
  fontSize?: number;
  textColor?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  quote?: boolean;
  textAlign?: "left" | "center" | "right";
  locked?: boolean;
  text?: string;
  textHtml?: string;
  src?: string;
  alt?: string;
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

export interface PDFMarkSearchResult {
  fileId: string;
  fileName: string;
  mark: PDFMark;
}

export function normalizeMarkSearchText(value: string): string {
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

export function migratePDFMarks(value: unknown): PDFMark[] {
  if (!Array.isArray(value)) return [];
  const supported = new Set(["highlight", "underline", "bracket", "symbol", "text", "image", "crop"]);
  return value.flatMap((raw): PDFMark[] => {
    if (!raw || typeof raw !== "object") return [];
    const mark = raw as Record<string, unknown>;
    if (!supported.has(String(mark.type))) return [];
    const page = Math.max(1, Math.floor(Number(mark.page) || 1));
    const id = typeof mark.id === "string" && mark.id ? mark.id : crypto.randomUUID();
    const now = Date.now();
    const migrated: Record<string, unknown> = {
      ...mark,
      id,
      page,
      type: mark.type as PDFMark["type"],
      color: typeof mark.color === "string" ? mark.color : "#7aa2f7",
      createdAt: Number(mark.createdAt) || now,
      updatedAt: Number(mark.updatedAt) || now
    };
    if (mark.type === "underline") {
      const x1 = clampMarkPoint(Number(mark.x1 ?? .1));
      const x2 = clampMarkPoint(Number(mark.x2 ?? .2));
      const y = clampMarkPoint(Number(mark.y1 ?? mark.y2 ?? .5));
      Object.assign(migrated, { x1, x2, y1: y, y2: y });
    }
    return [migrated as unknown as PDFMark];
  });
}

export function searchPDFMarks(
  files: readonly { id: string; name: string }[],
  marksByFile: Readonly<Record<string, readonly PDFMark[]>>,
  query: string
): PDFMarkSearchResult[] {
  const normalizedQuery = normalizeMarkSearchText(query);
  if (!normalizedQuery) return [];
  return files.flatMap(file =>
    (marksByFile[file.id] ?? [])
      .filter(mark => normalizeMarkSearchText([
        mark.text ?? "",
        mark.alt ?? "",
        mark.type,
        mark.symbol ?? "",
        mark.symbol === "tick" ? "must remember" : "",
        mark.symbol === "square" ? "important" : "",
        mark.symbol === "arrow" ? "read passage" : "",
        mark.symbol === "memorise" ? "memorise exact wording" : "",
        mark.stars ? String(mark.stars) : ""
      ].join(" ")).includes(normalizedQuery))
      .map(mark => ({ fileId: file.id, fileName: file.name, mark }))
  ).sort((a, b) => a.fileName.localeCompare(b.fileName) || a.mark.page - b.mark.page);
}

export function clampMarkPoint(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}
