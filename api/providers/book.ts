
import { join } from "node:path";
import { convertContentToMarkdown, splitPageBodyFromFooter } from "shamela/content";
import { getBookFile, getBookInfo, getPage } from "turath-sdk";
import { allowRequest, asRecord, asText, clientKey, stablePassageId, toPlainText, type ProviderBook, type ProviderName } from "../../server/providers/shared.ts";
import { callShamelaTool, listShamelaTools, unwrapMcpContent } from "../../server/providers/shamela-mcp.ts";
type Request = { method?: string; body?: unknown; headers?: Record<string, string | string[] | undefined> };
type Response = { status: (code: number) => Response; json: (body: unknown) => void };
function metadataFrom(body: Record<string, unknown>) {
  return { title: asText(body.title), author: asText(body.author), sourceUrl: asText(body.sourceUrl),
    science: asText(body.category), edition: asText(body.edition), publisher: asText(body.publisher), year: asText(body.year) };
}
const bookCache = new Map<string, { book: ProviderBook; cachedAt: number }>();
export function mapPages(provider: ProviderName, id: string, raw: unknown, metadata: ReturnType<typeof metadataFrom>): ProviderBook {
  const root = asRecord(raw);
  const book = asRecord(root.book);
  const source = Object.keys(book).length ? book : root;
  const meta = asRecord(source.meta);
  const indexes = asRecord(source.indexes);
  const headings = Array.isArray(indexes.headings) ? indexes.headings.map(asRecord) : [];
  const shamelaTitles = Array.isArray(source.titles) ? source.titles.map(asRecord) : [];
  const rawPages = Array.isArray(source.pages) ? source.pages as unknown[] : Array.isArray(source.parts)
    ? (source.parts as unknown[]).flatMap(part => Array.isArray(asRecord(part).pages) ? asRecord(part).pages as unknown[] : []) : [];
  const passages = rawPages.map((value, index) => {
    const page = asRecord(value);
    const rawBody = asText(page.content, page.body, page.text);
    const splitContent = provider === "shamela" ? splitPageBodyFromFooter(rawBody) : [rawBody, ""] as const;
    const bodyText = provider === "shamela" ? toPlainText(convertContentToMarkdown(splitContent[0])) : toPlainText(rawBody);
    const footnotes = toPlainText(asText(page.footnote, page.footnotes)) || toPlainText(convertContentToMarkdown(splitContent[1]));
    const pageNo = asText(page.page_number, page.page, page.number, page.id);
    const part = asText(page.part, page.volume, page.vol);
    const indexedHeadings = headings.filter(item => String(item.page) === pageNo).map(item => "#".repeat(Math.max(2, Math.min(6, Number(item.level) + 1 || 2))) + " " + asText(item.title)).join(String.fromCharCode(10));
    const legacyHeadings = shamelaTitles.filter(item => String(item.page) === pageNo || String(item.page) === String(index + 1)).map(item => "## " + toPlainText(asText(item.content, item.title)));
    const heading = toPlainText(asText(page.title, page.heading)) || [indexedHeadings, legacyHeadings.join(String.fromCharCode(10))].filter(Boolean).join(String.fromCharCode(10));
    const label = [part ? `Vol. ${part}` : "", pageNo ? `p. ${pageNo}` : ""].filter(Boolean).join(" · ");
    const text = [label ? `[${label}]` : "", heading, bodyText, footnotes ? `Footnotes:\n${footnotes}` : ""].filter(Boolean).join("\n");
    return text.trim() ? { id: stablePassageId(provider, id, index), text } : null;
  }).filter((item): item is { id: string; text: string } => Boolean(item));
  if (!passages.length) {
    const content = toPlainText(asText(source.content, source.text));
    if (content) passages.push({ id: stablePassageId(provider, id, 0), text: content });
  }
  const title = asText(source.title, source.name, meta.name, metadata.title) || `Untitled ${provider} book ${id}`;
  const author = asText(source.author, source.authorName, meta.author, metadata.author);
  return { provider, providerId: id, title, author, language: /[\u0600-\u06ff]/.test(title + author + (passages[0]?.text ?? "")) ? "ar" : "auto",
    sourceUrl: metadata.sourceUrl || (provider === "shamela" ? `https://shamela.ws/book/${id}` : `https://turath.io/book/${id}`),
    science: metadata.science, edition: metadata.edition || asText(source.edition, meta.edition, meta.details), publisher: asText(source.publisher, meta.publisher, metadata.publisher), year: metadata.year || asText(source.year, meta.year),
    volume: asText(source.volume) || (Array.isArray(source.parts) ? String(source.parts.length) : ""), passages };
}
async function fetchShamelaBook(id: string, body: Record<string, unknown>): Promise<ProviderBook> {
  const apiKey = process.env.SHAMELA_API_KEY;
  if (apiKey) {
    const shamela = await import("shamela");
    shamela.configure({
      apiKey,
      booksEndpoint: process.env.SHAMELA_API_BOOKS_ENDPOINT || "https://shamela.ws/api/books",
      masterPatchEndpoint: process.env.SHAMELA_API_MASTER_PATCH_ENDPOINT || "https://shamela.ws/api/master_patch",
      sqlJsWasmUrl: join(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm")
    });
    const book = await shamela.getBook(Number(id));
    const bookRecord = asRecord(book);
    return mapPages("shamela", id, { ...bookRecord, title: asText(body.title, bookRecord.title), author: asText(body.author, bookRecord.author) }, metadataFrom(body));
  }
  const tools = await listShamelaTools();
  const tool = tools.find(item => /get.?book|book.?info|read.?book|book.?page|get.?page/i.test(item.name + " " + (item.description ?? "")) && !/search/i.test(item.name));
  if (tool) {
    const properties = asRecord(asRecord(tool.inputSchema).properties);
    const args: Record<string, unknown> = {};
    for (const key of Object.keys(properties)) {
      if (/book.?id|id/i.test(key)) args[key] = Number(id);
      if (/page|limit|count/i.test(key)) args[key] = 100;
    }
    const response = unwrapMcpContent(await callShamelaTool(tool.name, args));
    const result = mapPages("shamela", id, response, metadataFrom(body));
    if (result.passages.length > 1) return result;
  }
  throw new Error("Shamela search is available without credentials, but full-book import requires a Shamela API key. Request one from mail@shamela.ws, then add SHAMELA_API_KEY and the two endpoint secrets to your hosting environment. Do not put the key in the browser or repository.");
}
export default async function handler(req: Request, res: Response) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!allowRequest('book:' + clientKey(req.headers), 120, 60_000)) return res.status(429).json({ error: 'Book import rate limit reached. Wait a minute and continue.' });
  const body = asRecord(req.body);
  const provider = body.provider === "shamela" ? "shamela" : body.provider === "turath" ? "turath" : null;
  const id = asText(body.providerId);
  if (!provider || !id || !/^\d+$/.test(id)) return res.status(400).json({ error: "A valid provider and numeric book ID are required." });
  try {
    const cacheKey = provider + ":" + id;
    let cached = bookCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt > 15 * 60 * 1000) { bookCache.delete(cacheKey); cached = undefined; }
    let book: ProviderBook;
    if (cached) book = cached.book;
    else if (provider === "shamela") book = await fetchShamelaBook(id, body);
    else {
      const [file, info] = await Promise.allSettled([getBookFile(Number(id)), getBookInfo(Number(id))]);
      const infoValue = info.status === "fulfilled" ? asRecord(info.value) : {};
      let fileValue: Record<string, unknown> = {};
      if (file.status === "fulfilled") fileValue = asRecord(file.value);
      else {
        if (info.status !== "fulfilled") throw file.reason;
        const indexes = asRecord(infoValue.indexes);
        const generated = asRecord(infoValue.indexes_generated);
        const pageMap = Array.isArray(indexes.page_map) ? indexes.page_map : Array.isArray(generated.page_map) ? generated.page_map : [];
        const bounds = Object.values(asRecord(indexes.volume_bounds)).map(value => Array.isArray(value) ? Number(value[1]) || 0 : 0);
        const pageCount = pageMap.length || Math.max(0, ...bounds);
        if (!pageCount) throw new Error("Turath has no complete JSON dump and exposes no page index for fallback import.");
        if (pageCount > 12000) throw new Error("This Turath title exceeds the safe one-session page import limit. Use its original Turath page reader for this unusually large work.");
        const pages: Record<string, unknown>[] = [];
        for (let first = 1; first <= pageCount; first += 12) {
          const batchNumbers = Array.from({ length: Math.min(12, pageCount - first + 1) }, (_, index) => first + index);
          const batch = await Promise.all(batchNumbers.map(pageNumber => getPage(Number(id), pageNumber)));
          for (const page of batch) {
            const meta = asRecord(page.meta);
            pages.push({
              page: meta.page,
              vol: meta.vol,
              author_name: meta.author_name,
              title: Array.isArray(meta.headings) ? meta.headings.join(String.fromCharCode(10)) : "",
              text: page.text
            });
          }
        }
        const firstPageMeta = pages.length ? asRecord(pages[0]) : {};
        fileValue = { ...infoValue, pages, author: asText(body.author, firstPageMeta.author_name) };
      }
      book = mapPages("turath", id, { ...infoValue, ...fileValue }, metadataFrom({
        ...body,
        title: asText(body.title, asRecord(infoValue.meta).name, infoValue.title),
        author: asText(body.author, infoValue.author, asRecord(infoValue.meta).author),
        sourceUrl: asText(body.sourceUrl, infoValue.url)
      }));
    }
    if (!book.passages.length) throw new Error("The provider returned book metadata but no readable pages.");
    if (!cached) {
      bookCache.set(cacheKey, { book, cachedAt: Date.now() });
      if (bookCache.size > 4) bookCache.delete(bookCache.keys().next().value as string);
    }
    const offset = Math.max(0, Number(body.offset) || 0);
    const limit = Math.min(250, Math.max(25, Number(body.limit) || 150));
    const passages = book.passages.slice(offset, offset + limit);
    const nextOffset = offset + passages.length;
    return res.status(200).json({ book: { ...book, passages }, totalPassages: book.passages.length, nextOffset, hasMore: nextOffset < book.passages.length });
  } catch (error) {
    return res.status(502).json({ error: error instanceof Error ? error.message : "Provider book retrieval failed." });
  }
}
