const send = (message: unknown) => {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

let buffer = ""

process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk: string) => {
  buffer += chunk

  for (let nl = buffer.indexOf("\n"); nl !== -1; nl = buffer.indexOf("\n")) {
    const line = buffer.slice(0, nl).trim()
    buffer = buffer.slice(nl + 1)

    if (line === "") continue

    const msg = JSON.parse(line) as {
      readonly id?: string | number
      readonly method?: string
      readonly params?: { readonly protocolVersion?: string }
    }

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
