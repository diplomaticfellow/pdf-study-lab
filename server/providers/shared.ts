export type ProviderName = "shamela" | "turath";
export type ProviderSearchResult = {
  provider: ProviderName;
  providerId: string;
  title: string;
  author: string;
  language: "ar" | "en" | "auto";
  sourceUrl: string;
  description?: string;
  category?: string;
  edition?: string;
  year?: string;
  page?: string;
};
export type ProviderBook = {
  provider: ProviderName;
  providerId: string;
  title: string;
  author: string;
  language: "ar" | "en" | "auto";
  sourceUrl: string;
  science?: string;
  edition?: string;
  publisher?: string;
  year?: string;
  volume?: string;
  passages: { id: string; text: string }[];
};
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function asText(...values: unknown[]): string {
  for (const value of values) if (typeof value === "string" || typeof value === "number") {
    const text = String(value).trim();
    if (text) return text;
  }
  return "";
}
export function firstArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  for (const key of ["data", "results", "books", "items", "passages", "matches", "hits"]) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
    const nested = asRecord(record[key]);
    for (const inner of ["data", "results", "items", "books", "passages", "matches", "hits"]) {
      if (Array.isArray(nested[inner])) return nested[inner] as unknown[];
    }
  }
  return [];
}
export function languageOf(...values: unknown[]): "ar" | "en" | "auto" {
  const text = values.map(value => typeof value === "string" ? value : "").join(" ");
  if (/[\u0600-\u06ff]/.test(text)) return "ar";
  if (/[A-Za-z]/.test(text)) return "en";
  return "auto";
}
export function toPlainText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/<br\s*\/?\s*>/gi, "\n").replace(/<\/(p|div|h[1-6]|li)>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/[\t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
export function stablePassageId(provider: ProviderName, bookId: string, index: number): string {
  return `${provider}:${bookId}:passage:${index + 1}`;
}


const rateBuckets = new Map<string, { resetAt: number; count: number }>();
export function allowRequest(key: string, maximum: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { resetAt: now + windowMs, count: 1 });
    if (rateBuckets.size > 2000) {
      for (const [entry, value] of rateBuckets) if (value.resetAt <= now) rateBuckets.delete(entry);
    }
    return true;
  }
  if (bucket.count >= maximum) return false;
  bucket.count += 1;
  return true;
}
export function clientKey(headers?: Record<string, string | string[] | undefined>): string {
  const forwarded = headers?.["x-forwarded-for"];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0];
  return String(first || headers?.["x-real-ip"] || "local").trim().slice(0, 80);
}
