import type { ProviderSearchResult } from '../../server/providers/shared.ts';
import { allowRequest, asRecord, asText, clientKey, firstArray, languageOf, toPlainText } from '../../server/providers/shared.ts';
import { callShamelaTool, listShamelaTools, unwrapMcpContent } from '../../server/providers/shamela-mcp.ts';
import { search as searchTurath } from 'turath-sdk';

type Request = { method?: string; body?: unknown; headers?: Record<string, string | string[] | undefined> };
type Response = { status: (code: number) => Response; json: (body: unknown) => void };

export function dedupeResults(results: Array<ProviderSearchResult | null>): ProviderSearchResult[] {
  const unique = new Map<string, ProviderSearchResult>();
  for (const item of results) {
    if (!item) continue;
    const key = item.provider + ':' + item.providerId;
    const prior = unique.get(key);
    unique.set(key, prior ? {
      ...prior,
      author: prior.author || item.author,
      description: prior.description || item.description,
      category: prior.category || item.category,
      page: prior.page || item.page
    } : item);
  }
  return [...unique.values()];
}

export function normalizeTurath(value: unknown): ProviderSearchResult[] {
  return dedupeResults(firstArray(value).map((item): ProviderSearchResult | null => {
    const row = asRecord(item);
    const rawMeta = row.meta;
    let meta = asRecord(rawMeta);
    if (typeof rawMeta === 'string') {
      try { meta = asRecord(JSON.parse(rawMeta)); } catch { /* malformed metadata is optional */ }
    }
    const id = asText(row.book_id, row.bookId, row.id, asRecord(row.book).id);
    const title = asText(meta.book_name, meta.name, row.title, row.bookTitle, row.book_title, asRecord(row.book).title, row.name);
    if (!id || !title) return null;
    const author = asText(meta.author_name, row.author, row.authorName, asRecord(row.author).name);
    return {
      provider: 'turath',
      providerId: id,
      title,
      author,
      language: languageOf(title, author),
      sourceUrl: asText(row.url, row.sourceUrl, meta.url) || 'https://turath.io/book/' + id,
      description: toPlainText(asText(row.snip, row.snippet, row.text, row.content, row.excerpt)).slice(0, 420),
      category: asText(row.category, meta.category, meta.cat_id, asRecord(row.category).name),
      edition: asText(row.edition, meta.details),
      year: asText(row.year),
      page: asText(meta.page)
    };
  }));
}

export function normalizeShamela(value: unknown): ProviderSearchResult[] {
  const unwrapped = unwrapMcpContent(value);
  const root = asRecord(unwrapped);
  const direct = firstArray(unwrapped);
  const records = direct.length ? direct : firstArray(root.result);
  const candidates = records.length ? records : [root];
  return dedupeResults(candidates.map((item): ProviderSearchResult | null => {
    const row = asRecord(item);
    const id = asText(row.bookId, row.book_id, row.id, asRecord(row.book).id);
    const title = asText(typeof row.book === 'string' ? row.book : '', row.book_name, row.book_title, row.title, row.bookTitle, asRecord(row.book).title);
    if (!id || !title) return null;
    const author = asText(row.author_name, row.author, row.authorName, asRecord(row.author).name);
    const page = asText(row.printedPage, row.printed_page, row.page, row.pageNumber);
    const sourceUrl = asText(row.url, row.sourceUrl) || 'https://shamela.ws/book/' + id;
    return {
      provider: 'shamela',
      providerId: id,
      title,
      author,
      language: languageOf(title, author),
      sourceUrl,
      description: toPlainText(asText(row.text, row.snippet, row.snip, row.content)).slice(0, 420),
      category: asText(row.category, row.categoryName),
      page
    };
  }));
}

async function shamelaSearch(query: string): Promise<ProviderSearchResult[]> {
  const tools = await listShamelaTools();
  const tool = tools.find(item => /search/i.test(item.name + ' ' + (item.description ?? '')));
  if (!tool) throw new Error('The official Shamela MCP server did not expose a search tool.');
  const properties = asRecord(asRecord(tool.inputSchema).properties);
  const args: Record<string, unknown> = {};
  const queryKey = Object.keys(properties).find(key => /query|search|term|text|question/i.test(key)) ?? 'query';
  args[queryKey] = query;
  for (const key of Object.keys(properties)) {
    const schema = asRecord(properties[key]);
    if (/limit|count|max.?results/i.test(key)) args[key] = 15;
    if (/scope|library/i.test(key)) {
      const choices = Array.isArray(schema.enum) ? schema.enum : [];
      args[key] = choices.includes('all') ? 'all' : choices[0] ?? 'all';
    }
  }
  const response = await callShamelaTool(tool.name, args);
  return normalizeShamela(response);
}

const searchCache = new Map<string, { expiresAt: number; payload: unknown }>();

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!allowRequest('search:' + clientKey(req.headers), 30, 60_000)) return res.status(429).json({ error: 'Search rate limit reached. Wait a minute and try again.' });
  const body = asRecord(req.body);
  const query = asText(body.query);
  if (query.length < 2 || query.length > 240) {
    return res.status(400).json({ error: 'Enter a search query between 2 and 240 characters.' });
  }
  const cacheKey = query.normalize('NFKC').trim().toLocaleLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return res.status(200).json(cached.payload);

  const [shamela, turath] = await Promise.allSettled([shamelaSearch(query), searchTurath(query)]);
  const shamelaResults = shamela.status === 'fulfilled' ? shamela.value : [];
  const turathResults = turath.status === 'fulfilled' ? normalizeTurath(turath.value) : [];
  const payload = {
    query,
    results: [...shamelaResults, ...turathResults],
    providers: {
      shamela: {
        ok: shamela.status === 'fulfilled',
        count: shamelaResults.length,
        error: shamela.status === 'rejected' ? String(shamela.reason instanceof Error ? shamela.reason.message : shamela.reason) : undefined
      },
      turath: {
        ok: turath.status === 'fulfilled',
        count: turathResults.length,
        error: turath.status === 'rejected' ? String(turath.reason instanceof Error ? turath.reason.message : turath.reason) : undefined
      }
    }
  };
  searchCache.set(cacheKey, { expiresAt: Date.now() + 30_000, payload });
  if (searchCache.size > 300) searchCache.delete(searchCache.keys().next().value as string);
  return res.status(200).json(payload);
}
