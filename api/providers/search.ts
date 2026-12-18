import type { ProviderSearchResult } from "./shared";
import { asRecord, asText, firstArray, languageOf, toPlainText } from "./shared";
import { callShamelaTool, listShamelaTools, unwrapMcpContent } from "./shamela-mcp";
import { search as searchTurath } from "turath-sdk";
type Request = { method?: string; body?: unknown };
type Response = { status: (code: number) => Response; json: (body: unknown) => void; setHeader?: (name: string, value: string) => void };
export function dedupeResults(results: Array<ProviderSearchResult | null>): ProviderSearchResult[] {\n  const unique = new Map<string, ProviderSearchResult>();\n  for (const item of results) { if (!item) continue; const key = item.provider + ":" + item.providerId; const prior = unique.get(key); unique.set(key, prior ? { ...prior, author: prior.author || item.author, description: prior.description || item.description, category: prior.category || item.category, page: prior.page || item.page } : item); }\n  return [...unique.values()];\n}\nfunction normalizeTurath(value: unknown): ProviderSearchResult[] {
  return dedupeResults(firstArray(value).map((item): ProviderSearchResult | null => {
    const row = asRecord(item);
    const rawMeta = row.meta;
    let meta = asRecord(rawMeta);
    if (typeof rawMeta === "string") { try { meta = asRecord(JSON.parse(rawMeta)); } catch { /* keep empty metadata */ } }
    const id = asText(row.book_id, row.bookId, row.id, asRecord(row.book).id);
    const title = asText(meta.name, row.title, row.bookTitle, row.book_title, asRecord(row.book).title, row.name);
    if (!id || !title) return null;
    const author = asText(row.author, row.authorName, asRecord(row.author).name);
    return { provider: "turath", providerId: id, title, author, language: languageOf(title, author),
      sourceUrl: asText(row.url, row.sourceUrl) || `https://turath.io/book/${id}`,
      description: toPlainText(asText(row.snip, row.snippet, row.text, row.content, row.excerpt)).slice(0, 420),
      category: asText(row.category, meta.category, meta.cat_id, asRecord(row.category).name), edition: asText(row.edition, meta.details), year: asText(row.year) };
  }).filter((item): item is ProviderSearchResult => item !== null);
}
export function normalizeShamela(value: unknown): ProviderSearchResult[] {
  const root = asRecord(unwrapMcpContent(value));
  const records = firstArray(root).length ? firstArray(root) : firstArray(asRecord(root.result));
  const candidates = records.length ? records : [root];
  return dedupeResults(candidates.map((item): ProviderSearchResult | null => {
    const row = asRecord(item);
    const id = asText(row.bookId, row.book_id, row.id, asRecord(row.book).id);
    const title = asText(row.book, row.title, row.bookTitle, asRecord(row.book).title);
    if (!id || !title) return null;
    const author = asText(row.author, row.authorName, asRecord(row.author).name);
    const page = asText(row.printedPage, row.page, row.pageNumber);
    const sourceUrl = asText(row.url, row.sourceUrl) || `https://shamela.ws/book/${id}`;
    return { provider: "shamela", providerId: id, title, author, language: languageOf(title, author),
      sourceUrl, description: toPlainText(asText(row.text, row.snippet, row.content)).slice(0, 420),
      category: asText(row.category, row.categoryName), page };
  }).filter((item): item is ProviderSearchResult => Boolean(item));
}
async function shamelaSearch(query: string): Promise<ProviderSearchResult[]> {
  const tools = await listShamelaTools();
  const tool = tools.find(item => /search/i.test(item.name + " " + (item.description ?? "")));
  if (!tool) throw new Error("The official Shamela MCP server did not expose a search tool.");
  const properties = asRecord(asRecord(tool.inputSchema).properties);
  const args: Record<string, unknown> = {};
  const queryKey = Object.keys(properties).find(key => /query|search|term|text|question/i.test(key)) ?? "query";
  args[queryKey] = query;
  for (const key of Object.keys(properties)) {
    if (/limit|count|max.?results/i.test(key)) args[key] = 15;
    if (/scope|library/i.test(key)) args[key] = "all";
  }
  const response = await callShamelaTool(tool.name, args);
  return normalizeShamela(response);
}
export default async function handler(req: Request, res: Response) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const body = asRecord(req.body);
  const query = asText(body.query);
  if (query.length < 2 || query.length > 240) return res.status(400).json({ error: "Enter a search query between 2 and 240 characters." });
  const [shamela, turath] = await Promise.allSettled([shamelaSearch(query), searchTurath(query)]);
  const results = [
    ...(shamela.status === "fulfilled" ? shamela.value : []),
    ...(turath.status === "fulfilled" ? normalizeTurath(turath.value) : [])
  ];
  return res.status(200).json({
    query, results,
    providers: {
      shamela: { ok: shamela.status === "fulfilled", count: shamela.status === "fulfilled" ? shamela.value.length : 0,
        error: shamela.status === "rejected" ? String(shamela.reason instanceof Error ? shamela.reason.message : shamela.reason) : undefined },
      turath: { ok: turath.status === "fulfilled", count: turath.status === "fulfilled" ? normalizeTurath(turath.value).length : 0,
        error: turath.status === "rejected" ? String(turath.reason instanceof Error ? turath.reason.message : turath.reason) : undefined }
    }
  });
}
