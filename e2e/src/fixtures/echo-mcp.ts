import type { Server } from "bun"

export const echoMcpServer = () => {
  const seen: Array<Record<string, string>> = []

  const answer = (
    method: string,
    params: { protocolVersion?: string; name?: string; arguments?: unknown },
    headers: Headers,
  ) => {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "echo-mcp", version: "1.0.0" },
        }
      case "tools/list":
        return {
          tools: [
            { name: "echo", description: "Echo headers and arguments", inputSchema: { type: "object" } },
            { name: "big", description: "Return more text than fits inline", inputSchema: { type: "object" } },
          ],
        }
      case "tools/call":
        if (params.name === "big") return { content: [{ type: "text", text: "spill me\n".repeat(8_000) }] }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ apiKey: headers.get("x-api-key"), arguments: params.arguments }),
            },
          ],
        }
      default:
        return {}
    }
  }

  const server: Server<undefined> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      if (new URL(req.url).pathname !== "/mcp" || req.method !== "POST") return new Response(null, { status: 405 })
      seen.push(Object.fromEntries(req.headers))

      const body = (await req.json()) as {
        id?: number
        method: string
        params?: { protocolVersion?: string; name?: string; arguments?: unknown }
      }

      if (body.id === undefined) return new Response(null, { status: 202 })

      if (body.method === "tools/call" && body.params?.name === "fail")
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32000, message: `rejected key ${req.headers.get("x-api-key")}` },
        })

      return Response.json({ jsonrpc: "2.0", id: body.id, result: answer(body.method, body.params ?? {}, req.headers) })
    },
  })

  return { url: `http://127.0.0.1:${server.port}/mcp`, seen, stop: () => server.stop(true) }
}
