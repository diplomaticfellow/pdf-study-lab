
import { join } from "node:path";
import { convertContentToMarkdown } from "shamela/content";
import { getBookFile, getBookInfo } from "turath-sdk";
import { asRecord, asText, stablePassageId, toPlainText, type ProviderBook, type ProviderName } from "./shared";
import { callShamelaTool, listShamelaTools, unwrapMcpContent } from "./shamela-mcp";
type Request = { method?: string; body?: unknown };
type Response = { status: (code: number) => Response; json: (body: unknown) => void };
function metadataFrom(body: Record<string, unknown>) {
  return { title: asText(body.title), author: asText(body.author), sourceUrl: asText(body.sourceUrl),
    science: asText(body.category), edition: asText(body.edition), year: asText(body.year) };
}
function mapPages(provider: ProviderName, id: string, raw: unknown, metadata: ReturnType<typeof metadataFrom>): ProviderBook {
  const root = asRecord(raw);
  const book = asRecord(root.book);
  const source = Object.keys(book).length ? book : root;
  const meta = asRecord(source.meta);
  const indexes = asRecord(source.indexes);
  const headings = Array.isArray(indexes.headings) ? indexes.headings.map(asRecord) : [];
  const rawPages = Array.isArray(source.pages) ? source.pages as unknown[] : Array.isArray(source.parts)
    ? (source.parts as unknown[]).flatMap(part => Array.isArray(asRecord(part).pages) ? asRecord(part).pages as unknown[] : []) : [];
  const passages = rawPages.map((value, index) => {
    const page = asRecord(value);
    const rawBody = asText(page.content, page.body, page.text);
    const bodyText = provider === "shamela" ? toPlainText(convertContentToMarkdown(rawBody)) : toPlainText(rawBody);
    const footnotes = toPlainText(asText(page.footnote, page.footnotes));
    const pageNo = asText(page.page_number, page.page, page.number, page.id);
    const part = asText(page.part, page.volume, page.vol);
    const indexedHeadings = headings.filter(item => String(item.page) === pageNo).map(item => "#".repeat(Math.max(2, Math.min(6, Number(item.level) + 1 || 2))) + " " + asText(item.title)).join("\\n");
    const heading = toPlainText(asText(page.title, page.heading)) || indexedHeadings;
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
    science: metadata.science, edition: metadata.edition, year: metadata.year,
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
    return mapPages("shamela", id, { ...book, title: asText(body.title), author: asText(body.author) }, metadataFrom(body));
  }
  const tools = await listShamelaTools();
  const tool = tools.find(item => /book|page|read/i.test(item.name + " " + (item.description ?? "")));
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
  const body = asRecord(req.body);
  const provider = body.provider === "shamela" ? "shamela" : body.provider === "turath" ? "turath" : null;
  const id = asText(body.providerId);
  if (!provider || !id || !/^\d+$/.test(id)) return res.status(400).json({ error: "A valid provider and numeric book ID are required." });
  try {
    let book: ProviderBook;
    if (provider === "shamela") book = await fetchShamelaBook(id, body);
    else {
      const [file, info] = await Promise.allSettled([getBookFile(Number(id)), getBookInfo(Number(id))]);
      if (file.status !== "fulfilled") throw file.reason;
      const infoValue = info.status === "fulfilled" ? asRecord(info.value) : {};
      const fileValue = asRecord(file.value);
      book = mapPages("turath", id, { ...infoValue, ...fileValue }, metadataFrom({
        ...body, title: asText(body.title, infoValue.title, asRecord(infoValue.book).title),
        author: asText(body.author, infoValue.author, asRecord(infoValue.author).name),
        sourceUrl: asText(body.sourceUrl, infoValue.url)
      }));
    }
    if (!book.passages.length) throw new Error("The provider returned book metadata but no readable pages.");
    return res.status(200).json({ book });
  } catch (error) {
    return res.status(502).json({ error: error instanceof Error ? error.message : "Provider book retrieval failed." });
  }
}
