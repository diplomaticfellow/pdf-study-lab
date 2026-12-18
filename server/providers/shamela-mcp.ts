import { asRecord, asText } from "./shared.ts";
const endpoint = "https://mcp.shamela.ws";
type McpSession = { sessionId?: string; protocolVersion: string };
async function postMcp(body: unknown, session?: McpSession): Promise<{ result: unknown; session: McpSession }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": session?.protocolVersion ?? "2025-03-26"
  };
  if (session?.sessionId) headers["mcp-session-id"] = session.sessionId;
  const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Shamela MCP returned HTTP ${response.status}`);
  const sessionId = response.headers.get("mcp-session-id") ?? session?.sessionId;
  const contentType = response.headers.get("content-type") ?? "";
  let payload: unknown = null;
  if (response.status !== 202) {
    const raw = await response.text();
    if (contentType.includes("text/event-stream")) {
      const dataLines = raw.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim());
      const last = dataLines.at(-1);
      if (last) { try { payload = JSON.parse(last); } catch { payload = { raw: last }; } }
    } else if (raw.trim()) {
      try { payload = JSON.parse(raw); } catch { payload = { raw }; }
    }
  }
  const envelope = asRecord(payload);
  if (envelope.error) throw new Error(asText(asRecord(envelope.error).message) || "Shamela MCP request failed");
  return { result: envelope.result ?? payload, session: { sessionId, protocolVersion: "2025-03-26" } };
}
export async function callShamelaTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  const initialized = await postMcp({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "study-lab", version: "1.0.0" } }
  });
  await postMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, initialized.session);
  const called = await postMcp({
    jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: args }
  }, initialized.session);
  return called.result;
}
export async function listShamelaTools(): Promise<Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>> {
  const initialized = await postMcp({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "study-lab", version: "1.0.0" } }
  });
  await postMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, initialized.session);
  const response = await postMcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, initialized.session);
  const result = asRecord(response.result);
  return Array.isArray(result.tools) ? result.tools as Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> : [];
}
export function unwrapMcpContent(value: unknown): unknown {
  const record = asRecord(value);
  if (record.isError === true) throw new Error("Shamela MCP tool call failed: " + asText((record.content as unknown[] | undefined)?.map(item => asText(asRecord(item).text)).join(" ")));
  if (record.structuredContent) return record.structuredContent;
  if (Array.isArray(record.content)) {
    const texts = (record.content as unknown[]).map(item => asText(asRecord(item).text)).filter(Boolean);
    if (texts.length) {
      const joined = texts.join("\n");
      try { return JSON.parse(joined); } catch { return { text: joined }; }
    }
  }
  return record.structuredContent ?? value;
}
