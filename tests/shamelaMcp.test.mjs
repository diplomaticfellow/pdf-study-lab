import test from "node:test";
import assert from "node:assert/strict";
import { callShamelaTool, listShamelaTools, unwrapMcpContent } from "../server/providers/shamela-mcp.ts";

test("Shamela MCP adapter initializes a session, discovers tools and calls them", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ method: string; headers: Headers; params?: Record<string, unknown> }> = [];
  globalThis.fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    const request = JSON.parse(String(init?.body ?? "{}")) as { method: string; params?: Record<string, unknown> };
    calls.push({ method: request.method, headers, params: request.params });
    if (request.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26" } }), {
        status: 200, headers: { "content-type": "application/json", "mcp-session-id": "study-lab-session" }
      });
    }
    if (request.method === "notifications/initialized") {
      return new Response(null, { status: 202, headers: { "mcp-session-id": "study-lab-session" } });
    }
    if (request.method === "tools/list") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "search_books", inputSchema: { properties: { query: { type: "string" } } }] } }), {
        status: 200, headers: { "content-type": "application/json", "mcp-session-id": "study-lab-session" }
      });
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: JSON.stringify({ books: [{ id: 1 }] }) }] } }), {
      status: 200, headers: { "content-type": "application/json", "mcp-session-id": "study-lab-session" }
    });
  };
  try {
    const tools = await listShamelaTools();
    assert.equal(tools[0]?.name, "search_books");
    const result = await callShamelaTool("search_books", { query: "كتاب التوحيد" });
    assert.deepEqual(unwrapMcpContent(result), { books: [{ id: 1 }] });
    const toolCall = calls.find(call => call.method === "tools/call");
    assert.equal(toolCall?.headers.get("mcp-session-id"), "study-lab-session");
    assert.deepEqual(toolCall?.params, { name: "search_books", arguments: { query: "كتاب التوحيد" } });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
