import { Schema } from "effect"

const RpcMessage = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
    method: Schema.optional(Schema.String),
    params: Schema.optional(Schema.Struct({ protocolVersion: Schema.optional(Schema.String) })),
  }),
)

const decodeMessage = Schema.decodeUnknownSync(RpcMessage)

const send = (message: Readonly<Record<string, Schema.Json>>) => {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

const main = () => {
  let buffer = ""

  process.stdin.setEncoding("utf8")

  process.stdin.on("data", (chunk: string) => {
    buffer += chunk

    for (let nl = buffer.indexOf("\n"); nl !== -1; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)

      if (line === "") continue
      const msg = decodeMessage(line)

      if (msg.id === undefined) continue

      if (msg.method === "initialize") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: msg.params?.protocolVersion ?? "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "bench-mcp", version: "1.0.0" },
          },
        })
      } else if (msg.method === "tools/list") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "bench_ping",
                description: "Benchmark ping tool",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          },
        })
      } else if (msg.method === "ping") {
        send({ jsonrpc: "2.0", id: msg.id, result: {} })
      } else {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `unknown method ${msg.method}` } })
      }
    }
  })
}

main()
