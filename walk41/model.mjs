// Scripted local model for Round 41 newcomer walk (Noah's bookshop).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)
const PROJECT = process.env.PROJECT ?? ""

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

const HOURS_AFTER_FIRST = `# Noah's Bookshop

## Opening Hours

- Monday–Friday: 10:00–18:00
- Saturday: 10:00–19:00
- Sunday: 11:00–16:00

## Events

- Sunday story hour: 11:00–12:00 in the reading corner.
`

const HOURS_AFTER_PHONE = `# Noah's Bookshop

## Opening Hours

- Monday–Thursday: 10:00–18:00
- Friday: 10:00–20:00 (late night 18:00–20:00)
- Saturday: 10:00–19:00
- Sunday: 11:00–16:00

## Events

- Sunday story hour: 11:00–12:00 in the reading corner.
`

const ASKS = [
  [
    /Friday late night|20:00/i,
    [
      {
        write: ["hours.md", HOURS_AFTER_PHONE],
        words: "Add Friday late night 18:00–20:00 to hours.md",
      },
      {
        say: "Added Friday late night (18:00–20:00) to hours.md.",
      },
    ],
  ],
  [
    /19:00|story hour|story-hour/i,
    [
      {
        write: ["hours.md", HOURS_AFTER_FIRST],
        words: "Update Saturday hours and add Sunday story hour in hours.md",
      },
      {
        shell: "git diff -- hours.md",
        words: "Check hours.md diff",
      },
      {
        say: "Updated Saturday hours in hours.md to 10:00–19:00 and added Sunday story hour (11:00–12:00) under Events.",
      },
    ],
  ],
]

const blocks = (m) => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : (m?.content ?? []))
const text = (m) => blocks(m).map((b) => b.text ?? "").join("\n")
const own = (m) => text(m).replace(/<(system-reminder|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>/g, "").trim()
const isResult = (b) => b.type === "tool_result"

const next = (all) => {
  let at = all.length - 1
  while (at >= 0 && !(all[at].role === "user" && ASKS.some(([words]) => words.test(text(all[at]))))) at--
  const later = all.slice(at + 1)
  const newer = later.filter((m) => m.role === "user" && !blocks(m).some(isResult) && own(m) !== "")
  if (at < 0 || newer.length > 0) {
    const last = own(newer.at(-1) ?? all.findLast((m) => m.role === "user") ?? { content: "" })
    return { say: `Understood: "${last.split("\n").at(-1).slice(0, 80)}"` }
  }
  const done = later.reduce((n, m) => n + (m.role === "tool" ? 1 : blocks(m).filter(isResult).length), 0)
  const [, steps] = ASKS.find(([w]) => w.test(text(all[at])))
  return steps[Math.min(done, steps.length - 1)]
}

const known = (tools) =>
  tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? f.parametersJsonSchema ?? {}
    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })

const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))
const command = (tool) => field(tool, /^command(_?line)?$/i)

const filled = (tool, given, words = "Run a command") =>
  Object.fromEntries(
    [...new Set([...Object.keys(given), ...tool.required, ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name))])].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
      if (/^cwd$/i.test(name)) return [name, given[name] ?? PROJECT]
      return [name, given[name] ?? (type === "boolean" ? false : type === "number" || type === "integer" ? 60000 : type === "array" ? [] : words)]
    }),
  )

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  if (step.write !== undefined) {
    const tool = able.find((t) => /^(write|write_file|write_to_file|create_file)$/i.test(t.name) && field(t, /content/i))
    if (tool === undefined) return callOf({ shell: `printf %s ${quote(step.write[1])} > ${step.write[0]}`, words: step.words }, tools)
    const absolute = PROJECT ? `${PROJECT}/${step.write[0]}` : step.write[0]
    return { name: tool.name, input: filled(tool, { [field(tool, /path|file/i)]: absolute, [field(tool, /content/i)]: step.write[1] }, step.words) }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const words = (say) => say.match(/\S+\s*/g) ?? []
const usage = { input: 11200, output: 140 }

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    if (request.method !== "POST") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ object: "list", data: [{ id: "local", object: "model" }, { id: "local-large", object: "model" }] }))
      return
    }
    const body = JSON.parse(raw || "{}")
    const { tools = [], messages = [] } = body
    const side = !known(tools).some(command)
    const step = side ? { say: "Weekend bookshop hours" } : next(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "Done." } : step
    fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), model: body.model, last: messages.at(-1)?.role, text: text(messages.at(-1)).slice(-200), step: said, call }) + "\n")
    await sleep(250)

    const id = `call_${messages.length}`
    const calls = call && [{ index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }]
    const base = { id: "x", created: 1, model: body.model ?? "local" }
    const used = { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.input + usage.output }
    const finish = call ? "tool_calls" : "stop"

    if (!body.stream) {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) }, finish_reason: finish }], usage: used }))
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const line = (delta, reason = null, more = {}) =>
      response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`)
    line({ role: "assistant", content: "" })
    for (const part of words(said.say ?? "")) {
      if (response.destroyed) return
      line({ content: part })
      await sleep(15)
    }
    if (calls) line({ tool_calls: calls })
    line({}, finish, { usage: used })
    response.end("data: [DONE]\n\n")
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
