import { createServer } from "node:http";
import { URL } from "node:url";
try { process.loadEnvFile(".env.local"); } catch { try { process.loadEnvFile(".env"); } catch { /* local environment variables may be injected by the shell */ } }
const port = Number(process.env.API_PORT || 8787);
createServer(async (request, response) => {
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  const routes: Record<string, () => Promise<{ default: (req: { method?: string; body?: unknown; headers?: Record<string, string | string[] | undefined> }, res: { status: (code: number) => any; json: (body: unknown) => void }) => Promise<unknown> | unknown }>> = {
    "/api/providers/search": () => import("../api/providers/search.ts"),
    "/api/providers/book": () => import("../api/providers/book.ts"),
    "/api/health": () => import("../api/health.ts")
  };
  const load = routes[pathname];
  if (!load) { response.writeHead(404).end("Not found"); return; }
  if (request.method !== "POST" && !(pathname === "/api/health" && request.method === "GET")) { response.writeHead(405).end("Method not allowed"); return; }
  try {
    let raw = "";
    if (request.method === "POST") for await (const chunk of request) raw += chunk.toString();
    const body = raw ? JSON.parse(raw) : {};
    const handler = (await load()).default;
    await handler({ method: request.method, body, headers: request.headers }, {
      status(code: number) { response.statusCode = code; return this; },
      json(payload: unknown) { response.setHeader("content-type", "application/json; charset=utf-8"); response.end(JSON.stringify(payload)); }
    });
  } catch (error) {
    console.error("Provider API error:", error);
    if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : "Internal provider API error" }));
  }
}).listen(port, "127.0.0.1", () => console.log("Study Lab provider API listening on " + port));
