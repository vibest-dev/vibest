import fs from "node:fs"
import http from "node:http"

// A model that only repeats a script, for walking Vibest without an account: the protocols of Claude Code, Pi, OpenCode,
// Grok Build and Antigravity. Every request is noted in $MODEL_LOG with the texts it held.
const LOG = process.env.MODEL_LOG
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const run = (command, about) => ({ run: command, about })
const helper = (harness, title, task) => "vibest run --harness " + harness + " --title '" + title + "' '" + task + "'"
const [WORKS, RESTS] = (process.env.HELPERS ?? "pi opencode").split(" ")

const SCRIPTS = [
  { on: /Start a helper on (\w+) called (\w+) and tell it: ([^\n<]+)/, steps: [([, harness, title, task]) => run(helper(harness, title, task.trim()), "Start a helper"), ([, , title]) => ({ say: title + " is at work." })] },
  { on: /restarted by vibest/i, steps: [run("echo I go on", "Go on"), { say: "I was restarted and I go on where I was." }] },
  { on: /Start two helpers/, steps: [
    run(helper(WORKS, "Cart", "Count the orders of last year by hand.") + " && " + helper(RESTS, "Payment", "Choose a bank for the shop."), "Start two helpers"),
    { say: "Two helpers are at work: Cart and Payment." },
  ] },
  { on: /Count the orders of last year/, steps: [process.env.HOLD ? { hold: true, say: "All orders are counted." } : run("sleep 1500", "Count the orders"), { say: "All orders are counted." }] },
  { on: /Choose a bank for the shop/, steps: [run("vibest attention open 'Which bank should the shop use?'", "Ask the person"), { say: "I asked you which bank to use." }] },
  { on: /Count the returns too/, steps: [{ say: "The returns are on my list now." }] },
  { on: /Look for new orders/, steps: [{ say: "No new orders." }] },
  { on: /Use the green bank/, steps: [{ say: "The green bank it is." }] },
  { on: /Write to (ses_[0-9A-Za-z]{26}) that the cart is ready/, steps: [([, to]) => run("vibest send " + to + " -- 'The cart is ready, says Cart.'", "Write to Payment"), { say: "I wrote to Payment." }] },
  { on: /The cart is ready, says Cart/, steps: [{ say: "Good, Cart is ready." }] },
  { on: /Boston fern costs (\d+) euro/, steps: [([, price]) => ({ say: "Noted: the Boston fern costs " + price + " euro." })] },
  { on: /gardener is called (\w+)/, steps: [([, name]) => ({ say: "Noted: " + name + " is your gardener." })] },
  { on: /What did we talk about/, steps: [(_, { before }) => ({ say: recall(before) })] },
  { on: /Look at the picture/, steps: [{ read: "garden.png" }, { say: "A garden in many colours." }] },
  { on: /Water the garden for a while/, steps: [run("sleep " + (process.env.WATER ?? 45), "Water the garden"), { say: "The garden is watered." }] },
  { on: /Send five notes to (ses_[0-9A-Za-z]{26})/, steps: [([, to]) => run("for n in one two three four five; do vibest send " + to + " -- \"Note number $n\"; done", "Send five notes"), { say: "Five notes are sent." }] },
  { on: /Note number/, steps: [(_, { last }) => ({ say: "I read: " + [...last.matchAll(/Note number (\w+)/g)].map((m) => m[1]).join(", ") + "." })] },
  { on: /Say hello from the (\w+)/, steps: [([, place]) => ({ say: "Hello from the " + place + "." })] },
  { on: /What is in this photo/, steps: [{ say: "Rows of flowers in many colours." }] },
  { on: /You can now message: (ses_\w+)/, steps: [([, to]) => ({ say: "I may write to " + to + " now." })] },
]

// What was said before the last question, out of what the program sent along, and nothing else.
const recall = (before) => {
  const price = /Boston fern costs (\d+) euro/.exec(before)?.[1]
  const name = /gardener is called (\w+)/.exec(before)?.[1]
  const facts = [price && "the Boston fern costs " + price + " euro", name && name + " is your gardener"].filter(Boolean)
  return facts.length === 0 ? "I know of no earlier talk." : "We talked about this: " + facts.join(", and ") + "."
}

const TOOLS = {
  ask: /^(ask_?question|ask_?user_?question|question)$/i,
  run: /^(bash|shell|run_terminal.*|run_command|execute_command)$/i,
  read: /^(read|read_file|view_file)$/i,
  edit: /^(edit|search_?replace|str_?replace|edit_file|replace_file_content)$/i,
  write: /^(write|write_file|write_to_file|create_file)$/i,
  grep: /^(grep|grep_search)$/i,
  todos: /^(todo_?write|update_?todos?|update_steps|manage_todo.*)$/i,
}

const valueOf = (name, step, cwd) => {
  const path = step.read ?? step.edit ?? step.write
  if (/desc|explan|summary|instruction|action/i.test(name)) return step.about ?? "Change the cart"
  if (/pattern|query|regex/i.test(name)) return step.grep
  if (/^command(_?line)?$/i.test(name)) return step.run
  if (/^old|^target$|target_?content/i.test(name)) return step.old
  if (/^new|replacement/i.test(name)) return step.new
  if (/content|contents/i.test(name)) return step.content
  if (/^cwd$|workdir|working_dir|search_?path|search_?dir|^directory$/i.test(name)) return cwd
  if (/path|target_?file|^file$/i.test(name)) return step.grep ? cwd + "/src" : path && cwd + "/" + path
  if (/^WaitMs/.test(name)) return step.background ? 1000 : 10000
  if (/^block_until_ms$/.test(name)) return step.background ? 0 : undefined
  if (/start_?line/i.test(name)) return 1
  if (/end_?line/i.test(name)) return 100
}

const typeOf = (s) => String(Array.isArray(s?.type) ? s.type[0] : (s?.type ?? "string")).toLowerCase()

const fallback = (s) => {
  if (s?.enum) return s.enum[0]
  switch (typeOf(s)) {
    case "boolean": return false
    case "number": case "integer": return 5000
    case "array": return []
    case "object": return {}
  }
  return "Change the cart"
}

const asked = (step, schema) => {
  const item = schema?.properties?.questions?.items?.properties ?? {}
  return {
    ...(schema?.properties?.title && { title: "The shop" }),
    questions: step.ask.map(({ id, text, options, many = false }) => ({
      ...(item.id && { id }),
      ...(item.prompt ? { prompt: text } : { question: text }),
      ...(item.header && { header: id }),
      ...(item.allow_multiple && { allow_multiple: many }),
      ...(item.is_multi_select && { is_multi_select: many }),
      ...(item.multiSelect && { multiSelect: many }),
      ...(item.multiple && { multiple: many }),
      options: options.map((label, n) => (item.options?.items?.type === "string" ? label : { ...(item.options?.items?.properties?.id && { id: id + n }), label, ...(item.options?.items?.properties?.description && { description: label })})),
    })),
  }
}

const fill = (schema, step, cwd) => {
  if (step.ask) return asked(step, schema)
  const out = {}
  for (const [name, s] of Object.entries(schema?.properties ?? {})) {
    const required = schema.required?.includes(name)
    if (typeOf(s) === "array" && s.items?.properties && step.edit) { if (/edit|chunk/i.test(name) && !schema.properties.Target) out[name] = [fill(s.items, step, cwd)]; continue }
    if (typeOf(s) === "array" && s.items?.properties && step.todos) {
      out[name] = step.todos.map(([text, status], n) => Object.fromEntries(Object.entries(s.items.properties).flatMap(([field, f]) => {
        if (/status/i.test(field)) return [[field, (f.enum ?? []).find((e) => e.toLowerCase().replace(/^.*?status_/, "") === status) ?? (status === "completed" && f.enum?.includes("done") ? "done" : status)]]
        if (/^id$/i.test(field)) return [[field, String(n + 1)]]
        if (/priority/i.test(field)) return [[field, "medium"]]
        if (/content|text|title|active/i.test(field)) return [[field, text]]
        return s.items.required?.includes(field) ? [[field, fallback(f)]] : []
      })))
      continue
    }
    const value = valueOf(name, step, cwd)
    const fits = value !== undefined && typeof value === (/number|integer/.test(typeOf(s)) ? "number" : "string") && !s.enum
    if (fits && (required || !/cwd|workdir|working_dir|start_?line|end_?line/i.test(name))) out[name] = value
    else if (required) out[name] = fallback(s)
  }
  return out
}

// The conversation that vibest hands to another program holds every sentence of before; none of them is a new wish.
const RECORD = /is handed (over|back) to you from/

const kindOf = (step) => Object.keys(TOOLS).find((k) => step[k] !== undefined)

const next = ({ items, tools, system, all, once }) => {
  const users = items.filter((i) => i.type === "user")
  const last = users.at(-1)?.text ?? ""
  if (tools.length === 0) return { say: "The shop" }
  if (RECORD.test(last)) return { say: "I have read what was said before." }
  const latest = items.findLastIndex((i) => i.type === "user" && !RECORD.test(i.text) && SCRIPTS.some((s) => s.on.test(i.text)))
  if (latest < 0) return { say: "Hello. Tell me what to do in the shop." }
  const script = SCRIPTS.find((s) => s.on.test(items[latest].text))
  const at = once ? items.findIndex((i) => i.type === "user" && !RECORD.test(i.text) && script.on.test(i.text)) : latest
  const done = items.slice(at).filter((i) => i.type === "result").length
  const cwd = process.env.PROJECT
  const before = system + "\n" + items.map((i) => i.text ?? "").join("\n") + "\n" + (all ?? "")
  const step = script.steps.map((s) => (typeof s === "function" ? s(script.on.exec(items[latest].text), { before, last }) : s))[done]
  if (step === undefined) return { say: "That is all." }
  const kind = kindOf(step)
  if (kind === undefined) return step
  const tool = tools.find((t) => TOOLS[kind].test(t.name))
  if (tool === undefined) return { say: "This program has no tool for " + kind + ": " + tools.map((t) => t.name).join(", ") }
  return { say: step.say, call: { name: tool.name, input: fill(tool.schema, step, cwd) } }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const words = (s) => s.match(/\S+\s*|\s+/g) ?? []
let calls = 0
const textOf = (c) => (typeof c === "string" ? c : (c ?? []).map((b) => b.text ?? "").join("\n"))

const openai = async (res, body) => {
  const items = body.messages.flatMap((m) => m.role === "user" ? [{ type: "user", text: textOf(m.content) }] : m.role === "tool" ? [{ type: "result" }] : [])
  const system = body.messages.filter((m) => m.role === "system" || m.role === "developer").map((m) => textOf(m.content)).join("\n")
  const tools = (body.tools ?? []).map((t) => t.function ?? t).map((t) => ({ name: t.name, schema: t.parameters }))
  const answer = next({ items, tools, system })
  if (answer.wait) await sleep(answer.wait)
  note(body, answer, tools, items)
  const call = answer.call && [{ index: 0, id: "call_" + ++calls, type: "function", function: { name: answer.call.name, arguments: JSON.stringify(answer.call.input) } }]
  const base = { id: "x", created: 1, model: body.model ?? "local" }
  const usage = { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 }
  const finish = call ? "tool_calls" : "stop"
  if (!body.stream) {
    res.writeHead(200, { "content-type": "application/json" })
    return res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: answer.say ?? "", ...(call && { tool_calls: call }) }, finish_reason: finish }], usage }))
  }
  const line = (delta, reason = null, more = {}) => res.write("data: " + JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more }) + "\n\n")
  res.writeHead(200, { "content-type": "text/event-stream" })
  line({ role: "assistant", content: "" })
  while (answer.hold && !res.destroyed && !fs.existsSync("/tmp/walk-release")) { line({ content: "" }); await sleep(1000) }
  if (res.destroyed) return
  if (answer.think) line({ reasoning_content: answer.think })
  for (const part of words(answer.say ?? "")) { line({ content: part }); await sleep(10) }
  if (call) line({ tool_calls: call })
  line({}, finish, { usage })
  res.end("data: [DONE]\n\n")
}

const anthropic = async (res, body) => {
  const items = body.messages.flatMap((m) => m.role !== "user" ? [] : typeof m.content === "string" ? [{ type: "user", text: m.content }] : m.content.map((b) => b.type === "tool_result" ? { type: "result" } : { type: "user", text: b.text ?? "" }))
  const system = textOf(body.system)
  const tools = (body.tools ?? []).map((t) => ({ name: t.name, schema: t.input_schema }))
  const answer = next({ items, tools, system })
  note(body, answer, tools, items)
  const content = [
    ...(answer.say ? [{ type: "text", text: answer.say }] : []),
    ...(answer.call ? [{ type: "tool_use", id: "toolu_" + ++calls, name: answer.call.name, input: answer.call.input }] : []),
  ]
  const stop = answer.call ? "tool_use" : "end_turn"
  const usage = { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const message = { id: "msg_" + ++calls, type: "message", role: "assistant", model: body.model, content, stop_reason: stop, stop_sequence: null, usage }
  if (!body.stream) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(message)) }
  const line = (type, data) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n")
  res.writeHead(200, { "content-type": "text/event-stream" })
  line("message_start", { message: { ...message, content: [], stop_reason: null } })
  while (answer.hold && !res.destroyed && !fs.existsSync("/tmp/walk-release")) { line("ping", {}); await sleep(1000) }
  if (res.destroyed) return
  for (const [index, block] of content.entries()) {
    line("content_block_start", { index, content_block: block.type === "text" ? { type: "text", text: "" } : { ...block, input: {} } })
    if (block.type === "text") for (const part of words(block.text)) { line("content_block_delta", { index, delta: { type: "text_delta", text: part } }); await sleep(10) }
    else line("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } })
    line("content_block_stop", { index })
  }
  line("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage })
  line("message_stop", {})
  res.end()
}

const gemini = async (res, body, stream) => {
  const items = (body.contents ?? []).flatMap((m) => m.parts.flatMap((p) => p.functionResponse ? [{ type: "result" }] : m.role !== "model" && p.text !== undefined ? [{ type: "user", text: p.text }] : []))
  const system = (body.systemInstruction?.parts ?? body.system_instruction?.parts ?? []).map((p) => p.text ?? "").join("\n")
  const tools = (body.tools ?? []).flatMap((t) => t.functionDeclarations ?? t.function_declarations ?? []).map((t) => ({ name: t.name, schema: t.parameters ?? t.parametersJsonSchema ?? t.parameters_json_schema }))
  const answer = next({ items, tools, system, once: true })
  if (answer.wait) await sleep(answer.wait)
  note(body, answer, tools, items)
  const parts = [
    ...(answer.think ? [{ text: answer.think, thought: true }] : []),
    ...(answer.say ? [{ text: answer.say }] : []),
    ...(answer.call ? [{ functionCall: { id: "fc_" + ++calls, name: answer.call.name, args: answer.call.input }, thoughtSignature: "c2ln" }] : []),
  ]
  const out = { candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 80, totalTokenCount: 1280 }, modelVersion: "local" }
  if (!stream) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(out)) }
  res.writeHead(200, { "content-type": "text/event-stream" })
  res.end("data: " + JSON.stringify(out) + "\n\n")
}

const note = (body, answer, tools, items) => {
  if (tools.length === 0) return
  const said = items.filter((i) => i.type === "user").map((i) => i.text.slice(-500))
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), model: body.model, held: items.length, said: said.slice(-6), pictures: (JSON.stringify(body).match(/"type":"image(_url)?"/g) ?? []).length, notes: (JSON.stringify(said).match(/Count the returns too/g) ?? []).length, answer }) + "\n")
}

http.createServer(async (req, res) => {
  let text = ""
  for await (const part of req) text += part
  try {
    const url = req.url ?? ""
    const body = text ? JSON.parse(text) : {}
    if (/completions|messages$|messages\?|enerateContent/.test(url)) await sleep(400)
    if (/chat\/completions/.test(url)) return await openai(res, body)
    if (/v1\/messages\/count_tokens/.test(url)) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"input_tokens":1200}') }
    if (/v1\/messages/.test(url)) return await anthropic(res, body)
    if (/enerateContent/.test(url)) await sleep(800)
    if (/:streamGenerateContent/.test(url)) return await gemini(res, body, true)
    if (/:generateContent/.test(url)) return await gemini(res, body, false)
    if (/:countTokens/.test(url)) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"totalTokens":1200}') }
    fs.appendFileSync(LOG, JSON.stringify({ other: req.method + " " + url, body: text.slice(0, 300) }) + "\n")
    if (/models/.test(url)) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ object: "list", data: [{ id: "local", object: "model" }], models: [{ name: "models/gemini-4-argon", displayName: "Local", inputTokenLimit: 200000, outputTokenLimit: 8000, supportedGenerationMethods: ["generateContent"] }] })) }
    res.writeHead(404).end("{}")
  } catch (error) {
    fs.appendFileSync(LOG, JSON.stringify({ error: String(error?.stack ?? error), url: req.url }) + "\n")
    res.destroy()
  }
}).listen(PORT, "127.0.0.1", () => console.log("model ready"))