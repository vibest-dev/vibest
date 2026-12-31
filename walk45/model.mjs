// Fast scripted OpenAI-compatible model for Round 45 phone speed walk.
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const SIGN_FORM = `<a2ui>
surface("main")
$/words = ""
root = Column([
  Text("The station sign says 18:00 while the pickup sheet says 17:00. Which closing time should we post?"),
  TextField("Notes for Counter", $/words, variant="longText"),
  Row([
    Button(Text("17:00"), "primary", action=Event("reply", userMessage="Post 17:00 on the station sign")),
    Button(Text("18:00"), action=Event("reply", userMessage="Keep 18:00 on the station sign"))
  ])
])
</a2ui>`

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

const textOf = (m) => {
  if (!m) return ""
  if (typeof m.content === "string") return m.content
  if (Array.isArray(m.content)) {
    return m.content.map((p) => (typeof p === "string" ? p : (p?.text ?? ""))).join("\n")
  }
  return ""
}

const known = (tools = []) =>
  tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? {}
    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })

const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))
const command = (tool) => field(tool, /^command(_?line)?$/i)

const filled = (tool, given, words = "Run a command") =>
  Object.fromEntries(
    [
      ...new Set([
        ...Object.keys(given),
        ...tool.required,
        ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name)),
      ]),
    ].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
      return [
        name,
        given[name] ??
          (type === "boolean"
            ? false
            : type === "number" || type === "integer"
              ? 60000
              : type === "array"
                ? []
                : words),
      ]
    }),
  )

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  return undefined
}

const decide = (messages) => {
  const last = messages.at(-1)
  if (last?.role === "tool") {
    return { say: "Done. Waiting on your sign confirmation.", fast: false }
  }
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const u = textOf(lastUser)
  if (/Batch \d+ packed/i.test(u) || /^Manifest \d+/i.test(u)) {
    return { say: "ok", fast: true }
  }
  if (/Confirm final batch 531/i.test(u)) {
    return { say: "Batch 531 confirmed and logged for pickup.", fast: true }
  }
  if (/Check counter closing/i.test(u)) {
    const uiCmd = `cat > /tmp/sign-form.a2ui <<'EOF'\n${SIGN_FORM}\nEOF\nvibest attention open "Confirm closing time for the station sign" --ui /tmp/sign-form.a2ui`
    return { shell: uiCmd, words: "Ask for closing time confirmation", fast: false }
  }
  if (/Lead morning dispatch/i.test(u)) {
    return { say: "Morning dispatch ready. Counter is checking the closing time sign.", fast: false }
  }
  return { say: "ok", fast: true }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const usage = { prompt_tokens: 1200, completion_tokens: 24, total_tokens: 1224 }

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    if (request.method !== "POST") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ object: "list", data: [{ id: "local", object: "model" }] }))
      return
    }
    const body = JSON.parse(raw || "{}")
    const { tools = [], messages = [] } = body
    const side = !known(tools).some(command)
    const step = side ? { say: "Dispatch", fast: true } : decide(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "ok", fast: true } : step

    if (!step.fast) {
      fs.appendFileSync(
        LOG,
        JSON.stringify({
          at: new Date().toISOString(),
          last: messages.at(-1)?.role,
          text: textOf(messages.at(-1)).slice(-160),
          step: said,
        }) + "\n",
      )
    }
    await sleep(step.fast ? 15 : 80)

    const id = `call_${messages.length}`
    const calls = call && [
      { index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } },
    ]
    const base = { id: "x", created: 1, model: body.model ?? "local" }
    const finish = call ? "tool_calls" : "stop"

    if (!body.stream) {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          ...base,
          object: "chat.completion",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) },
              finish_reason: finish,
            },
          ],
          usage,
        }),
      )
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const line = (delta, reason = null, more = {}) =>
      response.write(
        `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`,
      )
    line({ role: "assistant", content: "" })
    if (said.say) line({ content: said.say })
    if (calls) line({ tool_calls: calls })
    line({}, finish, { usage })
    response.end("data: [DONE]\n\n")
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
