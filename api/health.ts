type Request = { method?: string };
type Response = { status: (code: number) => Response; json: (body: unknown) => void };

export default function handler(req: Request, res: Response) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  return res.status(200).json({
    ok: true,
    node: process.version,
    providers: {
      shamelaSearch: "official MCP; no API key required",
      shamelaFullBookImport: Boolean(process.env.SHAMELA_API_KEY),
      turath: "public SDK"
    }
  });
}
