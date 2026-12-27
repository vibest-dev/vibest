import fs from "node:fs"
import http from "node:http"

const LOG = "/tmp/out/model.log"
const TURNS = "/tmp/out/model-turns.jsonl"

const COLOUR = {
  id: "colour",
  text: "Which colour should I write?",
  options: ["Red paint", "Green paint", "Blue paint"],
}

const SIZE = { id: "size", text: "What size?", options: ["Small", "Medium", "Large"] }

const TOPPINGS = {
  id: "toppings",
  text: "Which toppings?",
  options: ["Cheese", "Olives", "Peppers"],
  many: true,
}

const helperCmd = (h) => `vibest run --harness ${h} --title "Ask the colour" -- "Ask me which colour."`

const SCRIPTS = [
  {
    on: /What do we sell/,
    steps: [{ say: "Four plants: Boston fern, Snake plant, Peace lily and String of pearls." }],
  },
  { on: /Say hello/, steps: [{ say: "Hello again." }] },
  { on: /Ask me which colour/, steps: [{ ask: [COLOUR] }, { say: "The colour is noted." }] },
  { on: /Ask me size and toppings/, steps: [{ ask: [SIZE, TOPPINGS] }, { say: "The order is noted." }] },
  {
    on: /Ask a helper to pick a colour/,
    steps: [{ run: "HELPER", about: "Start a helper" }, { say: "A helper is asking." }],
  },
  { on: /^Green paint\s*$/, steps: [{ say: "I got Green paint." }] },
  { on: /^Blue paint\s*$/, steps: [{ say: "I got Blue paint." }] },
  { on: /^Red paint\s*$/, steps: [{ say: "I got Red paint." }] },
  { on: /Size: Large/, steps: [{ say: "I got the order." }] },
  { on: /Cheese, Peppers/, steps: [{ say: "I got the order." }] },
]

const TOOLS = {
  ask: /^(ask_?question|ask_?user_?question|question)$/i,
  run: /^(bash|shell|run_terminal.*|run_command|execute_command)$/i,
}

const valueOf = (name, step, cwd) => {
  if (/desc|explan|summary|instruction|action/i.test(name)) return step.about ?? "Run a command"

  if (/^command(_?line)?$/i.test(name)) return step.run

  if (/^cwd$|workdir|working_dir|^directory$/i.test(name)) return cwd

  if (name.startsWith("WaitMs")) return 10000

  if (/^block_until_ms$/.test(name)) return 10000
}

const typeOf = (s) => String(Array.isArray(s?.type) ? s.type[0] : (s?.type ?? "string")).toLowerCase()

const fallback = (s) => {
  if (s?.enum) return s.enum[0]

  switch (typeOf(s)) {
    case "boolean":
      return false
    case "number":
    case "integer":
      return 5000
    case "array":
      return []
    case "object":
      return {}
  }

  return "Run a command"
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
      options: options.map((label, n) =>
        item.options?.items?.type === "string"
          ? label
          : {
              ...(item.options?.items?.properties?.id && { id: id + n }),
              label,
              ...(item.options?.items?.properties?.description && { description: label }),
            },
      ),
    })),
  }
}

const fill = (schema, step, cwd) => {
  if (step.ask) return asked(step, schema)
  const out = {}

  for (const [name, s] of Object.entries(schema?.properties ?? {})) {
    const required = schema.required?.includes(name)
    const value = valueOf(name, step, cwd)

    const fits = value !== undefined && !s.enum

    if (fits && (required || !/cwd|workdir|working_dir/i.test(name))) out[name] = value
    else if (required) out[name] = fallback(s)
  }

  return out
}

const kindOf = (step) => Object.keys(TOOLS).find((k) => step[k] !== undefined)

const offered = {}

const next = ({ items, tools: now, all, project }) => {
  const who = project ?? /\/Projects\/([a-z]+)\/shop/.exec(all)?.[1] ?? "?"
  const seen = (offered[who] ??= new Map())

  for (const tool of now) seen.set(tool.name, tool)
  const tools = now.length === 0 ? now : [...seen].map(([key, tool]) => ({ ...tool, key }))

  if (tools.length === 0) return { say: "Four plants" }
  const latest = items.findLastIndex((i) => i.type === "user" && SCRIPTS.some((s) => s.on.test(i.text)))

  if (latest < 0) return { say: "Hello. Tell me what to do in this project." }
  const script = SCRIPTS.find((s) => s.on.test(items[latest].text))
  const at = project === "agy" ? items.findIndex((i) => i.type === "user" && script.on.test(i.text)) : latest
  const done = items.slice(at).filter((i) => i.type === "result").length

  const cwd = project
    ? process.env.HOME + "/Projects/" + project + "/shop"
    : (/\/home\/[a-z]+\/Projects\/[a-z]+\/shop/.exec(all)?.[0] ?? process.cwd())

  const harness = who === "agy" || who === "grok" ? who : "grok"

  const steps = script.steps
    .map((step) => (step.run === "HELPER" ? { ...step, run: helperCmd(harness) } : step))
    .filter((step) => kindOf(step) === undefined || tools.some((t) => TOOLS[kindOf(step)].test(t.key)))

  const step = steps[done]

  if (step === undefined) return { say: "That is all." }
  const kind = kindOf(step)

  if (kind === undefined) return step
  const tool = tools.find((t) => TOOLS[kind].test(t.key))

  return { think: step.think, say: step.say, call: { name: tool.name, input: fill(tool.schema, step, cwd) } }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const words = (s) => s.match(/\S+\s*|\s+/g) ?? []
const calls = { n: 0 }
const textOf = (c) => (Array.isArray(c) ? c.map((b) => b.text ?? b.content ?? "").join("\n") : (c ?? ""))

const recordTurn = (who, body, answer, items) => {
  const lastUser = items.filter((i) => i.type === "user").at(-1)?.text ?? ""
  const results = items.filter((i) => i.type === "result").length
  fs.appendFileSync(
    LOG,
    JSON.stringify({ at: new Date().toISOString(), who, lastUser: lastUser.slice(0, 400), results, answer }) + "\n",
  )
  fs.appendFileSync(
    TURNS,
    JSON.stringify({ at: new Date().toISOString(), who, lastUser, results, answer, body }) + "\n",
  )
}

const openai = async (res, body) => {
  const items = body.messages.flatMap((m) => {
    if (m.role === "user") return [{ type: "user", text: textOf(m.content) }]

    if (m.role === "tool") return [{ type: "result", text: textOf(m.content) }]

    return []
  })

  const tools = (body.tools ?? []).map((t) => t.function ?? t).map((t) => ({ name: t.name, schema: t.parameters }))
  const who = /\/Projects\/([a-z]+)\/shop/.exec(JSON.stringify(body.messages))?.[1] ?? "grok"

  const project = who === "agy" || who === "grok" ? who : undefined

  const answer = next({
    items,
    tools,
    all: JSON.stringify(body.messages),
    project,
  })

  if (answer.wait) await sleep(answer.wait)
  recordTurn(who, { messages: body.messages, tools: tools.map((t) => t.name) }, answer, items)

  const call = answer.call && [
    {
      index: 0,
      id: "call_" + (calls.n += 1),
      type: "function",
      function: { name: answer.call.name, arguments: JSON.stringify(answer.call.input) },
    },
  ]

  const base = { id: "x", created: 1, model: body.model ?? "local" }
  const usage = { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 }
  const finish = call ? "tool_calls" : "stop"

  if (!body.stream) {
    res.writeHead(200, { "content-type": "application/json" })

    return res.end(
      JSON.stringify({
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: answer.say ?? "", ...(call && { tool_calls: call }) },
            finish_reason: finish,
          },
        ],
        usage,
      }),
    )
  }

  const line = (delta, reason = null, more = {}) =>
    res.write(
      "data: " +
        JSON.stringify({
          ...base,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta, finish_reason: reason }],
          ...more,
        }) +
        "\n\n",
    )

  res.writeHead(200, { "content-type": "text/event-stream" })
  line({ role: "assistant", content: "" })

  if (answer.think) line({ reasoning_content: answer.think })

  for (const part of words(answer.say ?? "")) {
    line({ content: part })
    await sleep(10)
  }

  if (call) line({ tool_calls: call })
  line({}, finish, { usage })
  res.end("data: [DONE]\n\n")
}

const requests = { n: 0 }

const gemini = async (res, body, stream) => {
  if (body.tools && (requests.n += 1) < 80)
    fs.writeFileSync(
      "/tmp/out/agy-request-" + String(requests.n).padStart(2, "0") + ".json",
      JSON.stringify(body.contents, null, 1),
    )

  const items = (body.contents ?? []).flatMap((m) =>
    m.parts.flatMap((p) => {
      if (p.functionResponse) return [{ type: "result", text: JSON.stringify(p.functionResponse) }]

      if (m.role !== "model" && p.text !== undefined) return [{ type: "user", text: p.text }]

      return []
    }),
  )

  const system = (body.systemInstruction?.parts ?? body.system_instruction?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("\n")

  const tools = (body.tools ?? [])
    .flatMap((t) => t.functionDeclarations ?? t.function_declarations ?? [])
    .map((t) => ({ name: t.name, schema: t.parameters ?? t.parametersJsonSchema ?? t.parameters_json_schema }))

  const answer = next({ items, tools, all: system + JSON.stringify(body.contents), project: "agy" })

  if (answer.wait) await sleep(answer.wait)
  recordTurn("agy", { contents: body.contents, tools: tools.map((t) => t.name) }, answer, items)

  const parts = [
    ...(answer.think ? [{ text: answer.think, thought: true }] : []),
    ...(answer.say ? [{ text: answer.say }] : []),
    ...(answer.call
      ? [
          {
            functionCall: { id: "fc_" + (calls.n += 1), name: answer.call.name, args: answer.call.input },
            thoughtSignature: "c2ln",
          },
        ]
      : []),
  ]

  const out = {
    candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 80, totalTokenCount: 1280 },
    modelVersion: "local",
  }

  if (!stream) {
    res.writeHead(200, { "content-type": "application/json" })

    return res.end(JSON.stringify(out))
  }

  res.writeHead(200, { "content-type": "text/event-stream" })
  res.end("data: " + JSON.stringify(out) + "\n\n")
}

const seen = new Set()

http
  .createServer(async (req, res) => {
    let text = ""

    for await (const part of req) text += part

    try {
      const url = req.url ?? ""
      const body = text ? JSON.parse(text) : {}

      if (/completions|messages$|messages\?|enerateContent/.test(url)) await sleep(400)

      if (/chat\/completions/.test(url)) return await openai(res, body)

      if (/enerateContent/.test(url)) await sleep(800)

      if (/:streamGenerateContent/.test(url)) return await gemini(res, body, true)

      if (/:generateContent/.test(url)) return await gemini(res, body, false)

      if (/:countTokens/.test(url)) {
        res.writeHead(200, { "content-type": "application/json" })

        return res.end('{"totalTokens":1200}')
      }

      fs.appendFileSync(LOG, JSON.stringify({ other: req.method + " " + url, body: text.slice(0, 300) }) + "\n")

      if (/models/.test(url)) {
        res.writeHead(200, { "content-type": "application/json" })

        return res.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "local", object: "model" }],
            models: [
              {
                name: "models/gemini-4-argon",
                displayName: "Local",
                inputTokenLimit: 200000,
                outputTokenLimit: 8000,
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
        )
      }

      if (!seen.has(url)) {
        seen.add(url)
        fs.writeFileSync("/tmp/out/other-" + seen.size + ".txt", url + "\n" + text.slice(0, 2000))
      }

      res.writeHead(404).end("{}")
    } catch (error) {
      fs.appendFileSync(LOG, JSON.stringify({ error: String(error?.stack ?? error), url: req.url }) + "\n")
      res.destroy()
    }
  })
  .listen(8931, "127.0.0.1", () => console.log("model ready"))
