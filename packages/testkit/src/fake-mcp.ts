export interface FakeMcpTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: object
  readonly call: string
}

export const fakeMcpScript = (options: {
  readonly serverInfo: object
  readonly capabilities: object
  readonly instructions?: string
  readonly prelude?: string
  readonly tools?: ReadonlyArray<FakeMcpTool>
  readonly handlers?: string
}) => {
  const initialize = JSON.stringify({
    capabilities: options.capabilities,
    serverInfo: options.serverInfo,
    instructions: options.instructions,
  })

  const tools = options.tools ?? []
  const listed = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))

  const calls = tools.map(
    (tool) => `  if (msg.method === "tools/call" && msg.params?.name === ${JSON.stringify(tool.name)}) {
    send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: (() => { ${tool.call} })() }] } })
    return
  }`,
  )

  return `
import fs from "node:fs"
import readline from "node:readline"
${options.prelude ?? ""}
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n")
rl.on("line", (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? "2025-03-26", ...${initialize} } })
    return
  }
${
  options.tools === undefined
    ? ""
    : `  if (msg.method === "tools/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { tools: ${listed} } })
    return
  }`
}
${calls.join("\n")}
${options.handlers ?? ""}
})
`
}
