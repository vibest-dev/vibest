import fs from "node:fs"
import http from "node:http"

const LOG = "/tmp/out/model.log"
const CART = fs.readFileSync("/tmp/shop/src/cart.js", "utf8")
const OLD = CART.slice(CART.indexOf("  const missing"), CART.indexOf("  return missing"))
const NEW = "  const stock = await Promise.all(cart.map((line) => ask(line.id)))\n  const missing = cart.filter((_, n) => !stock[n]).map((line) => line.id)\n\n"

const WAIT = { id: "wait", text: "Which wait should the shop use?", options: ["10 seconds", "25 seconds"] }
const TELL = { id: "tell", text: "Whom do we tell?", options: ["The shop", "The warehouse", "The gardener"], many: true }

const PLAN = "# Ask once\n\n1. Ask for the stock of all plants at once.\n2. Run the tests."

const slow = (seconds, word) => "for i in " + Array.from({ length: seconds }, (_, n) => n + 1).join(" ") + "; do sleep 1; done; echo " + word

const SCRIPTS = [
  { on: /Ask me first, then watch/, steps: [{ ask: [WAIT] }, { run: "sleep 120", about: "Watch the server" }, { say: "Nothing happened." }] },
  { on: /Ask me first, then tell/, steps: [{ ask: [WAIT] }, { say: "I went on." }] },
  { on: /Ask me both, then watch/, steps: [{ ask: [WAIT, TELL] }, { run: "sleep 120", about: "Watch the server" }, { say: "Nothing happened." }] },
  { on: /Ask me two times/, steps: [{ ask: [WAIT] }, { ask: [TELL] }, { run: "sleep 120", about: "Watch the server" }, { say: "Nothing happened." }] },
  { on: /Ask for leave, then watch/, steps: [{ run: "echo one", about: "Say one" }, { run: "sleep 120", about: "Watch the server" }, { say: "Nothing happened." }] },
  { on: /Fail with a wrong key/, steps: [{ fail: 401 }] },
  { on: /Fail after a step/, steps: [{ say: "I begin.", run: "echo one", about: "Say one" }, { fail: 429 }] },
  { on: /Fail with a bad request/, steps: [{ fail: 400 }] },
  { on: /Fail once/, steps: [{ once: 500, say: "It went well after all." }] },
  { on: /Say hello/, steps: [{ say: "Hello again." }] },
  { on: /Show me every kind of step/, steps: [
    { think: "SECRET-THOUGHT First I count, then I look at the rest.", say: "I begin.", run: "seq 1 4000", about: "Count to 4000" },
    { run: "cat no-such-file", about: "Read a file that is not there" },
    { edit: "src/cart.js", old: OLD, new: NEW },
    { read: "logo.png" },
    { todos: [["Ask for all stock at once", "completed"], ["Measure the checkout", "in_progress"], ["Tell the shop", "pending"]] },
    { ask: [WAIT] },
    { search: "select:EnterPlanMode,ExitPlanMode" },
    { enter: true },
    { planfile: PLAN },
    { plan: PLAN },
    { say: "Every kind of step is done." },
  ] },
  { on: /Ask me about one wait/, steps: [{ ask: [WAIT] }, { say: "One answer came." }] },
  { on: /Ask me about both things/, steps: [{ ask: [WAIT, TELL] }, { say: "Both answers came." }] },
  { on: /Ask me in my own words/, steps: [{ ask: [WAIT] }, { say: "Your own words came." }] },
  { on: /Ask me for nothing/, steps: [{ ask: [WAIT] }, { say: "No answer came." }] },
  { on: /Ask for all of them at once/, steps: [
    { think: "The cart asks in a loop. I read it before I change it.", say: "I'll read the cart first.", read: "src/cart.js" },
    { run: "npm test", about: "Run the tests" },
    { run: "npm run lint", about: "Check the style" },
    { edit: "src/cart.js", old: OLD, new: NEW },
    { write: "docs/cart.md", content: "# Cart\n\nThe cart asks for the stock of all plants at once.\n" },
    { grep: "inStock" },
    { todos: [["Ask for all stock at once", "completed"], ["Measure the checkout", "in_progress"], ["Tell the shop", "pending"]] },
    { say: "The cart now asks for the stock of all plants at once:\n\n- ten plants take **0.3 seconds** instead of 3\n- all tests pass\n\n`npm run lint` does not exist in this project, so I could not check the style." },
  ] },
  { on: /Wait until the warehouse answers/, steps: [{ say: "I'll wait for it.", run: "sleep 15 && echo ready", about: "Wait for the warehouse" }, { say: "The warehouse is ready." }] },
  { on: /tell me how long it took/, steps: [{ say: "It took 15 seconds." }] },
  { on: /thank the warehouse/, steps: [{ say: "Thank you, warehouse." }] },
  { on: /Ask a helper to check the prices/, steps: [
    { run: "vibest run --harness pi --title \"Check the prices\" 'Compare the prices of all plants with the price list.'", about: "Start a helper" },
    { say: "A helper compares the prices. I will tell you what it finds." },
  ] },
  { on: /Compare the prices of all plants/, steps: [{ report: "All four prices are the same as in the price list." }, { say: "Sent." }] },
  { on: /All four prices are the same/, steps: [{ say: "The helper found no wrong price." }] },
  ...["lake", "forest", "river"].map((place) => ({ on: new RegExp("Tell the story of the " + place), steps: [{ story: place, say: Array.from({ length: 120 }, (_, n) => "- Day " + (n + 1) + ": the fern at the " + place + " grew a little and the lily had water.").join("\n") + "\n\nThat is the story." }] })),
  ...[["agy", 8123], ["grok", 8124]].map(([name, port]) => ({ on: new RegExp("Serve the shop of " + name), steps: [{ run: "node -e \"require('http').createServer((q, s) => s.end('open')).listen(" + port + ")\"", background: true, about: "Serve the shop" }, { say: "The shop is served." }] })),
  { on: /Open the shop/, steps: [{ run: "sleep 100", about: "Open the shop" }, { say: "The shop is open." }] },
  { on: /Is it open/, steps: [{ say: "It is open." }] },
  { on: /Who is there/, steps: [{ say: "Nobody yet." }] },
  { on: /Tell the story of the garden/, steps: [{ say: Array.from({ length: 120 }, (_, n) => "- Day " + (n + 1) + ": the fern in the garden grew a little and the lily had water.").join("\n") + "\n\nThat is the story." }] },
  { on: /Think about the garden/, steps: [{ wait: 20000, say: "The garden is fine." }] },
  { on: /Look at the logo/, steps: [{ read: "logo.png" }, { say: "The logo is a green leaf." }] },
  ...["fourth", "fifth", "sixth"].map((n, i) => ({ on: new RegExp("Watch the " + n + " server"), steps: [{ run: "sleep " + (124 + i), about: "Watch the " + n + " server" }, { say: "Nothing happened." }] })),
  { on: /Watch the second server/, steps: [{ run: "sleep 121", about: "Watch the second server" }, { say: "Nothing happened." }] },
  { on: /Watch the third server/, steps: [{ run: "sleep 122", about: "Watch the third server" }, { say: "Nothing happened." }] },
  { on: /Watch the server/, steps: [{ run: "sleep 120", about: "Watch the server" }, { say: "Nothing happened." }] },
  { on: /What do we sell/, steps: [{ say: "Four plants: Boston fern, Snake plant, Peace lily and String of pearls." }] },
]

const TOOLS = {
  search: /^ToolSearch$/,
  enter: /^(EnterPlanMode|SwitchMode)$/,
  planfile: /^PLANFILE$/,
  plan: /^(ExitPlanMode|CreatePlan)$/,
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
  if (/end_?line/i.test(name)) return CART.split("\n").length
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
  if (step.search) return { query: step.search, max_results: 5 }
  if (step.planfile) return { file_path: schema.planfile, content: step.planfile }
  if (step.enter || step.plan) return Object.fromEntries(Object.entries(schema?.properties ?? {}).flatMap(([name, s]) => /mode/i.test(name) ? [[name, "plan"]] : name === "plan" ? [[name, step.plan]] : schema.required?.includes(name) ? [[name, typeOf(s) === "string" && !s.enum ? "Ask once" : fallback(s)]] : []))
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

const kindOf = (step) => Object.keys(TOOLS).find((k) => step[k] !== undefined)

const offered = {}
const next = ({ items, tools: now, system, all, project }) => {
  const who = project ?? /\/Projects\/([a-z]+)\/shop/.exec(all)?.[1] ?? "?"
  const seen = (offered[who] ??= new Map())
  for (const tool of now) seen.set(tool.name, tool)
  const planfile = /\/home\/[a-z]+\/\.claude\/plans\/[\w-]+\.md/.exec(all)?.[0]
  if (project === "claude" && planfile && now.some((t) => t.name === "ExitPlanMode")) seen.set("PLANFILE", { name: "Write", schema: { planfile } })
  const tools = now.length === 0 ? now : [...seen].map(([key, tool]) => ({ ...tool, key }))
  const users = items.filter((i) => i.type === "user")
  const last = users.at(-1)?.text ?? ""
  if (/(create|write|provide|produce|generate)[^.]{0,60}(summary|checkpoint)|summari[sz]/i.test(last + system.slice(0, 400)) && !/Ask for all of them at once\.?\s*$/.test(last))
    return { say: "## Objective\n- The cart asks for the stock of all plants at once.\n\n## Work State\n### Completed\n- The tests pass. The helper found no wrong price." }
  if (tools.length === 0) return { say: "Stock of the cart" }
  const latest = items.findLastIndex((i) => i.type === "user" && SCRIPTS.some((s) => s.on.test(i.text)))
  if (latest < 0) return { say: "Hello. Tell me what to do in this project." }
  const script = SCRIPTS.find((s) => s.on.test(items[latest].text))
  const at = project === "agy" ? items.findIndex((i) => i.type === "user" && script.on.test(i.text)) : latest
  const done = items.slice(at).filter((i) => i.type === "result").length
  const cwd = project ? process.env.HOME + "/Projects/" + project + "/shop" : (/\/home\/[a-z]+\/Projects\/[a-z]+\/shop/.exec(all)?.[0] ?? process.cwd())
  const send = /(vibest send (?:--environment [0-9a-f-]{36} )?ses_[0-9A-Za-z]{26}) -- '<message>'/.exec(all)?.[1]
  const steps = script.steps
    .map((step) => (step.report === undefined ? step : { run: send + " -- '" + step.report + "'", about: "Report" }))
    .filter((step) => kindOf(step) === undefined || tools.some((t) => TOOLS[kindOf(step)].test(t.key)))
  const step = steps[done]
  if (step === undefined) return { say: "That is all." }
  const kind = kindOf(step)
  if (kind === undefined) return step
  const tool = tools.find((t) => TOOLS[kind].test(t.key))
  return { think: step.think, say: step.say, call: { name: tool.name, input: fill(tool.schema, step, cwd) } }
}

const FAILS = {
  400: ["The request is too long for this model.", "invalid_request_error", "context_length_exceeded", "INVALID_ARGUMENT"],
  401: ["The API key is not right.", "authentication_error", "invalid_api_key", "UNAUTHENTICATED"],
  429: ["You reached the limit of your plan.", "rate_limit_error", "rate_limit_exceeded", "RESOURCE_EXHAUSTED"],
  500: ["The service has a hiccup.", "api_error", "server_error", "INTERNAL"],
}
const failed = {}
const fails = (res, answer, who) => {
  const status = answer.fail ?? (answer.once && !failed[who] ? answer.once : undefined)
  if (status === undefined) return false
  if (answer.once) failed[who] = true
  const [message, type, code, name] = FAILS[status]
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), who, fails: status }) + "\n")
  const body = who === "agy" ? { error: { code: status, message, status: name } } : who === "claude" ? { type: "error", error: { type, message } } : { error: { message, type, code } }
  res.writeHead(status, { "content-type": "application/json" })
  res.end(JSON.stringify(body))
  return true
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const words = (s) => s.match(/\S+\s*|\s+/g) ?? []
let calls = 0
const textOf = (c) => (typeof c === "string" ? c : (c ?? []).map((b) => b.text ?? "").join("\n"))

const openai = async (res, body) => {
  const items = body.messages.flatMap((m) => m.role === "user" ? [{ type: "user", text: textOf(m.content) }] : m.role === "tool" ? [{ type: "result" }] : [])
  const system = body.messages.filter((m) => m.role === "system" || m.role === "developer").map((m) => textOf(m.content)).join("\n")
  const tools = (body.tools ?? []).map((t) => t.function ?? t).map((t) => ({ name: t.name, schema: t.parameters }))
  const answer = next({ items, tools, system, all: JSON.stringify(body.messages) })
  if (fails(res, answer, /\/Projects\/([a-z]+)\/shop/.exec(JSON.stringify(body.messages))?.[1] ?? "?")) return
  if (answer.wait) await sleep(answer.wait)
  note(body, answer, tools)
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
  const answer = next({ items, tools, system, all: system + JSON.stringify(body.messages), project: "claude" })
  if (fails(res, answer, "claude")) return
  note(body, answer, tools)
  const content = [
    ...(answer.think ? [{ type: "thinking", thinking: answer.think, signature: "c2ln" }] : []),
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
  for (const [index, block] of content.entries()) {
    line("content_block_start", { index, content_block: block.type === "text" ? { type: "text", text: "" } : block.type === "thinking" ? { type: "thinking", thinking: "", signature: "" } : { ...block, input: {} } })
    if (block.type === "text") for (const part of words(block.text)) { line("content_block_delta", { index, delta: { type: "text_delta", text: part } }); await sleep(10) }
    else if (block.type === "thinking") { line("content_block_delta", { index, delta: { type: "thinking_delta", thinking: block.thinking } }); line("content_block_delta", { index, delta: { type: "signature_delta", signature: block.signature } }) }
    else line("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } })
    line("content_block_stop", { index })
  }
  line("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage })
  line("message_stop", {})
  res.end()
}

let requests = 0
const gemini = async (res, body, stream) => {
  if (body.tools && ++requests < 40) fs.writeFileSync("/tmp/out/agy-request-" + String(requests).padStart(2, "0") + ".json", JSON.stringify(body.contents, null, 1))
  const items = (body.contents ?? []).flatMap((m) => m.parts.flatMap((p) => p.functionResponse ? [{ type: "result" }] : m.role !== "model" && p.text !== undefined ? [{ type: "user", text: p.text }] : []))
  const system = (body.systemInstruction?.parts ?? body.system_instruction?.parts ?? []).map((p) => p.text ?? "").join("\n")
  const tools = (body.tools ?? []).flatMap((t) => t.functionDeclarations ?? t.function_declarations ?? []).map((t) => ({ name: t.name, schema: t.parameters ?? t.parametersJsonSchema ?? t.parameters_json_schema }))
  const answer = next({ items, tools, system, all: system + JSON.stringify(body.contents), project: "agy" })
  if (fails(res, answer, "agy")) return
  if (answer.wait) await sleep(answer.wait)
  note(body, answer, tools)
  const parts = [
    ...(answer.think ? [{ text: answer.think, thought: true }] : []),
    ...(answer.say ? [{ text: answer.say }] : []),
    ...(answer.call ? [{ functionCall: { id: "fc_" + ++calls, name: answer.call.name, args: answer.call.input }, thoughtSignature: "c2ln" }] : []),
  ]
  const out = { candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 80, totalTokenCount: 1280 }, modelVersion: "local" }
  if (!stream) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(out)) }
  res.writeHead(200, { "content-type": "text/event-stream" })
  if (answer.story) {
    let written = 0
    const log = (event) => fs.appendFileSync("/tmp/out/stream.log", JSON.stringify({ at: new Date().toISOString().slice(11, 23), story: answer.story, event, day: (answer.say.match(/\S+\s*/g) ?? []).slice(0, written).join("").match(/Day \d+/g)?.at(-1) }) + "\n")
    log("begin")
    res.on("close", () => log(res.writableFinished ? "whole" : "the program closed it"))
    for (const part of words(answer.say)) {
      if (res.destroyed) return
      res.write("data: " + JSON.stringify({ ...out, candidates: [{ index: 0, content: { role: "model", parts: [{ text: part }] } }] }) + "\n\n")
      written++
      await sleep(15)
    }
    return res.end("data: " + JSON.stringify({ ...out, candidates: [{ index: 0, content: { role: "model", parts: [{ text: "" }] }, finishReason: "STOP" }] }) + "\n\n")
  }
  res.end("data: " + JSON.stringify(out) + "\n\n")
}

const seen = new Set()
const note = (body, answer, tools) => {
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), model: body.model, tools: tools.length, answer }) + "\n")
  const key = body.model + tools.map((t) => t.name).join()
  if (!seen.has(key)) { seen.add(key); fs.writeFileSync("/tmp/out/request-" + seen.size + ".json", JSON.stringify(body, null, 1)) }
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
}).listen(8931, "127.0.0.1", () => console.log("model ready"))