// Scripted OpenAI-compatible model for Round 47 phone + terminal walk (Lines 14, 21).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const textOf = (m) => {
  if (!m) return ""
  if (typeof m.content === "string") return m.content
  if (Array.isArray(m.content)) {
    return m.content.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("\n")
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
    [...new Set([...Object.keys(given), ...tool.required, ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name))])].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
      return [name, given[name] ?? (type === "boolean" ? false : type === "number" || type === "integer" ? 60000 : type === "array" ? [] : words)]
    }),
  )

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.write !== undefined) {
    const tool = able.find((t) => /^(write|write_file|create_file)$/i.test(t.name))
    if (tool) {
      const pathField = field(tool, /^path|file_?path$/i) ?? "path"
      const contentField = field(tool, /^content|text$/i) ?? "content"
      return { name: tool.name, input: filled(tool, { [pathField]: step.write.path, [contentField]: step.write.content }, step.words) }
    }
  }
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  return undefined
}

const PRICES_JSON = `{
  "currency": "GBP",
  "freeDeliveryOver": 25,
  "items": {
    "broad-bean": 2.8,
    "winter-garlic": 3.5,
    "sungold-tomato": 3.4,
    "sweet-basil": 2.4,
    "sugar-snap-pea": 2.9,
    "purple-broccoli": 3.1
  }
}
`

const decide = (messages) => {
  const last = messages.at(-1)
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const u = textOf(lastUser)
  const toolCount = messages.filter((m) => m.role === "tool").length

  if (last?.role === "tool") {
    const t = textOf(last)
    if (/Prepare the spring catalog/i.test(u)) {
      if (toolCount === 1) {
        return {
          shell: 'vibest run --harness pi --title "Price Checker" -- "Check heirloom tomato supplier price and save a draft note in your worktree." | tee /tmp/price-checker.json && grep -oE "ses_[0-9A-Za-z]{26}" /tmp/price-checker.json | head -n1 > /tmp/price-checker && echo checker_started',
          words: "Start Price Checker helper",
        }
      }
      if (/checker_started/.test(t)) {
        return {
          say: "Updated `prices.json` for `spring-catalog` (`sungold-tomato: £3.40`, `purple-broccoli: £3.10`) and started Price Checker in its own worktree.",
        }
      }
      return { say: "Spring catalog updates ready." }
    }
    if (/Check heirloom tomato supplier price/i.test(u)) {
      return { say: "Saved wholesale quote (`£3.35`) to `worktree-draft.txt` in my worktree." }
    }
    return { say: "ok" }
  }

  if (/Prepare the spring catalog/i.test(u)) {
    return { write: { path: "prices.json", content: PRICES_JSON }, words: "Update prices.json" }
  }
  if (/Check heirloom tomato supplier price/i.test(u)) {
    return {
      write: {
        path: "worktree-draft.txt",
        content: "Unsaved heirloom tomato supplier quote: £3.35 wholesale (Meadowbrook Spring).\n",
      },
      words: "Write worktree-draft.txt",
    }
  }
  if (/Count winter seed packets/i.test(u)) {
    return { say: "Counted 140 packets of broad beans and 95 packets of winter garlic." }
  }
  if (/Double check Sungold tomato/i.test(u)) {
    return { say: "Re-checked Sungold tomato seed price: £3.40 confirmed for spring catalog." }
  }
  if (/Log winter bulb order/i.test(u)) {
    return { say: "Logged winter bulb order #104 and reconciled shelf count." }
  }
  if (/Update care sheet/i.test(u)) {
    return { say: "Updated spring tomato watering care sheet in docs." }
  }
  return { say: "ok" }
}

const usage = { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
    const step = side ? { say: "Catalog Lead" } : decide(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "ok" } : step

    fs.appendFileSync(
      LOG,
      JSON.stringify({
        at: new Date().toISOString(),
        last: messages.at(-1)?.role,
        text: textOf(messages.at(-1)).slice(-200),
        step: said.shell ? { words: said.words } : said,
      }) + "\n",
    )
    await sleep(60)

    const id = `call_${messages.length}`
    const calls = call && [{ index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }]
    const base = { id: "x", created: 1, model: body.model ?? "local" }
    const finish = call ? "tool_calls" : "stop"

    if (!body.stream) {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) }, finish_reason: finish }],
          usage,
        }),
      )
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const line = (delta, reason = null) =>
      response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`)
    line({ role: "assistant", content: "" })
    if (said.say) line({ content: said.say })
    if (calls) line({ tool_calls: calls })
    line({}, finish)
    response.end("data: [DONE]\n\n")
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
