// The scripted model behind all five programs: it plays the story of the plant shop and never thinks. It speaks the three
// protocols they use: OpenAI (Pi, OpenCode, Grok Build), Anthropic (Claude Code) and Gemini (Antigravity).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
// Seconds until Cart reports, so that the ages on the cards differ.
const CART = Number(process.env.CART_AFTER ?? 75)

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

// Each is one agent of the conversation "Fast checkout". `hold`: it thinks for ever and so stays "Working".
const AGENTS = [
  {
    title: "Cart",
    issue: 1,
    harness: "agy",
    prompt: "Take I-1: ask for all stock at once.",
    steps: [
      { run: "git switch -c fix/cart-stock" },
      { run: "npm test", wait: CART },
      { run: "vibest issue update 1 --status done" },
      { report: "0.3 seconds instead of 3." },
      { say: "The cart asked for every plant by itself. Now it asks once: 0.3 seconds instead of 3." },
    ],
  },
  {
    title: "Payment",
    issue: 2,
    harness: "claude",
    prompt: "Take I-2: keep the payment session.",
    steps: [
      { run: "git switch -c fix/payment-session" },
      {
        say: "It stays open now. Clearing the old payment cache next.",
        agent: {
          description: "Clean temp payment cache",
          prompt: "Clean temp payment cache.",
          subagent_type: "general-purpose",
        },
      },
      { hold: true },
    ],
  },
  {
    title: "Checkout page",
    issue: 3,
    harness: "opencode",
    prompt: "Take I-3: show the progress.",
    steps: [
      { run: "git switch -c feat/progress" },
      { say: "The page asks for the stock a second time. I'm looking for the reason.", run: "cat src/checkout.js" },
      { hold: true },
    ],
  },
  {
    title: "Order emails",
    issue: 5,
    harness: "grok",
    prompt: "Take I-5: send the emails later.",
    steps: [
      { run: "git switch -c fix/email-queue" },
      { say: "They go out after the order now, so nobody waits for them.", run: "npm test" },
      { hold: true },
    ],
  },
  {
    title: "Speed test",
    issue: 6,
    harness: "pi",
    on: "linux-box",
    prompt: "Take I-6: fail above a second.",
    steps: [
      { run: "git switch -c test/checkout-speed" },
      { say: "The test buys one plant and stops the clock.", run: "ls test" },
      { hold: true },
    ],
  },
  {
    title: "Delivery day",
    issue: 4,
    harness: "claude",
    prompt: "Take I-4: show the delivery day earlier.",
    steps: [
      { run: "git switch -c feat/delivery-day" },
      {
        say: "The day can stand in the cart or at the checkout. That is for you to decide.",
        ask: {
          question: "Where should the delivery day show?",
          header: "Delivery day",
          multiSelect: false,
          options: [
            { label: "In the cart", description: "People see it early" },
            { label: "At the checkout", description: "People see it before they pay" },
          ],
        },
      },
      { hold: true },
    ],
  },
]

const start = (a) =>
  `vibest run --harness ${a.harness}${a.on ? " --environment " + a.on : ""} --issue ${a.issue} --title ${quote(a.title)} ${quote(a.prompt)}`

const SCRIPTS = [
  {
    on: "Checkout takes 5 seconds. Make it fast.",
    steps: [{ runs: AGENTS.map(start) }, { say: "Six parts, six agents, one for each. I'll tell you what they find." }],
  },
  { on: "0.3 seconds instead of 3.", steps: [{ say: "Cart is done: ten plants take 0.3 seconds now, not 3." }] },
  {
    on: "Make the plant photos smaller.",
    steps: [{ say: "40 photos, and half of them are done.", run: "ls" }, { hold: true }],
  },
  {
    on: "The stock is wrong after a refund.",
    steps: [
      { say: "The refund never gives the plant back. I write the test first, then the fix.", run: "ls" },
      { hold: true },
    ],
  },
  { on: "Put the new prices in.", steps: [{ run: "ls" }, { say: "214 prices changed, all in cents." }] },
  {
    on: "Write the help page for returns.",
    steps: [{ say: "The first draft is there. I'm checking its links.", run: "ls" }, { hold: true }],
  },
  {
    on: "Clean temp payment cache.",
    steps: [{ run: "rm -f tmp/payment-cache.json" }, { hold: true }],
  },
  ...AGENTS.map((a) => ({ on: a.prompt, steps: a.steps })),
]

const SHELL = /^(bash|shell|run_terminal.*|run_command|execute_command)$/i
const ASK = /^AskUserQuestion$/
const AGENT = /^(Agent|Task)$/

const filled = (tool, command, cwd) => {
  const { properties = {}, required = [] } = tool.schema ?? {}
  return Object.fromEntries(
    Object.entries(properties).flatMap(([name, s]) => {
      if (/^command(_?line)?$/i.test(name)) return [[name, command]]
      if (/^WaitMs/.test(name)) return [[name, 10000]]
      if (!required.includes(name)) return []
      if (/cwd|dir|path/i.test(name)) return [[name, cwd]]
      const type = String(Array.isArray(s.type) ? s.type[0] : s.type).toLowerCase()
      return [
        [
          name,
          s.enum
            ? s.enum[0]
            : type === "boolean"
              ? false
              : /number|integer/.test(type)
                ? 60000
                : type === "array"
                  ? []
                  : "Run it in the shop",
        ],
      ]
    }),
  )
}

// What the program gets as the next answer. `items`: { user: text } and { result: true }, oldest first.
const next = ({ items, tools, all, first = false }) => {
  // A request without tools is a side question, such as a name for the conversation.
  if (tools.length === 0) return { say: "The plant shop" }
  const known = (i) => i.user !== undefined && SCRIPTS.some((s) => i.user.includes(s.on))
  // Antigravity repeats the task after each result.
  const at = first ? items.findIndex(known) : items.findLastIndex(known)
  if (at < 0) return { say: "Hello. Tell me what to do in this project." }
  const script = SCRIPTS.find((s) => items[at].user.includes(s.on))
  let done = items.slice(at).filter((i) => i.result).length
  // Six calls of one answer bring six results.
  const step = script.steps.find((s) => {
    const calls = s.runs?.length ?? (s.run || s.ask || s.agent || s.report ? 1 : 0)
    if (done >= calls && calls > 0) {
      done -= calls
      return false
    }
    return true
  })
  if (step === undefined) return { say: "That is all." }
  const cwd = /\/[\w/.-]*\/\.vibest\/worktrees\/[\w/.-]*\w/.exec(all)?.[0] ?? process.env.HOME
  const send = /(vibest send (?:--environment [0-9a-f-]{36} )?ses_[0-9A-Za-z]{26}) -- '<message>'/.exec(all)?.[1]
  const runs = step.runs ?? (step.run ? [step.run] : step.report ? [`${send} -- ${quote(step.report)}`] : [])
  const shell = tools.find((t) => SHELL.test(t.name))
  const asks = tools.find((t) => ASK.test(t.name))
  const agentTool = tools.find((t) => AGENT.test(t.name))
  return {
    ...step,
    calls: [
      ...runs.map((command) => ({ name: shell?.name, input: filled(shell ?? {}, command, cwd) })),
      ...(step.ask ? [{ name: asks?.name, input: { questions: [step.ask] } }] : []),
      ...(step.agent && agentTool ? [{ name: agentTool.name, input: step.agent }] : []),
    ],
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
let count = 0
const id = (kind) => kind + "_" + ++count

// Waits without letting the program give up; false when it went away. Antigravity takes no comment lines (beat).
const waits = async (res, { hold, wait = 0 }, beat = ": wait\n\n") => {
  for (let left = wait; (hold || left > 0) && !res.destroyed; left -= 5) {
    res.write(beat)
    await sleep(Math.min(5, hold ? 5 : left) * 1000)
  }
  return !res.destroyed
}
const words = (say = "") => say.match(/\S+\s*/g) ?? []
const json = (res, value) => {
  res.writeHead(200, { "content-type": "application/json" })
  res.end(JSON.stringify(value))
}
const textOf = (c) => (typeof c === "string" ? c : (c ?? []).map((b) => b.text ?? "").join("\n"))

const openai = async (res, body) => {
  const items = body.messages.flatMap((m) =>
    m.role === "user" ? [{ user: textOf(m.content) }] : m.role === "tool" ? [{ result: true }] : [],
  )
  const tools = (body.tools ?? []).map((t) => t.function ?? t).map((t) => ({ name: t.name, schema: t.parameters }))
  const answer = noted(body, next({ items, tools, all: body.messages.map((m) => textOf(m.content)).join("\n") }))
  const { say = "", calls = [] } = answer
  const tool_calls =
    calls.length > 0 &&
    calls.map((c, index) => ({
      index,
      id: id("call"),
      type: "function",
      function: { name: c.name, arguments: JSON.stringify(c.input) },
    }))
  const base = { id: id("chat"), created: 1, model: body.model }
  const usage = { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 }
  const finish = tool_calls ? "tool_calls" : "stop"
  if (!body.stream)
    return json(res, {
      ...base,
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: say, ...(tool_calls && { tool_calls }) },
          finish_reason: finish,
        },
      ],
      usage,
    })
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
  if (!(await waits(res, answer))) return
  for (const part of words(say)) line({ content: part })
  if (tool_calls) line({ tool_calls })
  line({}, finish, { usage })
  res.end("data: [DONE]\n\n")
}

const anthropic = async (res, body) => {
  const items = body.messages.flatMap((m) =>
    m.role !== "user"
      ? []
      : typeof m.content === "string"
        ? [{ user: m.content }]
        : m.content.map((b) => (b.type === "tool_result" ? { result: true } : { user: b.text ?? "" })),
  )
  const tools = (body.tools ?? []).map((t) => ({ name: t.name, schema: t.input_schema }))
  const answer = noted(
    body,
    next({ items, tools, all: textOf(body.system) + "\n" + body.messages.map((m) => textOf(m.content)).join("\n") }),
  )
  const { say, calls = [] } = answer
  const content = [
    ...(say ? [{ type: "text", text: say }] : []),
    ...calls.map((c) => ({ type: "tool_use", id: id("toolu"), ...c })),
  ]
  const stop = calls.length > 0 ? "tool_use" : "end_turn"
  const usage = { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const message = {
    id: id("msg"),
    type: "message",
    role: "assistant",
    model: body.model,
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage,
  }
  if (!body.stream) return json(res, message)
  const line = (type, data) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n")
  res.writeHead(200, { "content-type": "text/event-stream" })
  line("message_start", { message: { ...message, content: [], stop_reason: null } })
  if (!(await waits(res, answer))) return
  for (const [index, block] of content.entries()) {
    const isText = block.type === "text"
    line("content_block_start", { index, content_block: isText ? { type: "text", text: "" } : { ...block, input: {} } })
    line("content_block_delta", {
      index,
      delta: isText
        ? { type: "text_delta", text: block.text }
        : { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
    })
    line("content_block_stop", { index })
  }
  line("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage })
  line("message_stop", {})
  res.end()
}

const gemini = async (res, body, stream) => {
  const items = (body.contents ?? []).flatMap((m) =>
    m.parts.flatMap((p) =>
      p.functionResponse ? [{ result: true }] : m.role !== "model" && p.text !== undefined ? [{ user: p.text }] : [],
    ),
  )
  const system = (body.systemInstruction ?? body.system_instruction)?.parts ?? []
  const tools = (body.tools ?? [])
    .flatMap((t) => t.functionDeclarations ?? t.function_declarations ?? [])
    .map((t) => ({ name: t.name, schema: t.parameters ?? t.parametersJsonSchema ?? t.parameters_json_schema }))
  const answer = noted(body, next({ items, tools, all: JSON.stringify([system, body.contents]), first: true }))
  const { say, calls = [] } = answer
  const parts = [
    ...(say ? [{ text: say }] : []),
    ...calls.map((c) => ({ functionCall: { id: id("fc"), name: c.name, args: c.input }, thoughtSignature: "c2ln" })),
  ]
  const out = {
    candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 80, totalTokenCount: 1280 },
    modelVersion: "local",
  }
  if (!stream) return json(res, out)
  res.writeHead(200, { "content-type": "text/event-stream" })
  if (await waits(res, answer, "")) res.end("data: " + JSON.stringify(out) + "\n\n")
}

const noted = (body, answer) => {
  fs.appendFileSync(
    LOG,
    JSON.stringify({
      at: new Date().toISOString().slice(11, 19),
      model: body.model,
      tools: (body.tools ?? []).length,
      answer,
    }) + "\n",
  )
  return answer
}

http
  .createServer(async (req, res) => {
    let text = ""
    for await (const part of req) text += part
    const url = req.url ?? ""
    try {
      const body = text ? JSON.parse(text) : {}
      if (/count_tokens/.test(url)) return json(res, { input_tokens: 1200 })
      if (/:countTokens/.test(url)) return json(res, { totalTokens: 1200 })
      if (/chat\/completions/.test(url)) return await openai(res, body)
      if (/v1\/messages/.test(url)) return await anthropic(res, body)
      if (/enerateContent/.test(url)) return await gemini(res, body, /:stream/.test(url))
      if (/models/.test(url))
        return json(res, {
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
        })
      fs.appendFileSync(LOG, JSON.stringify({ other: req.method + " " + url }) + "\n")
      res.writeHead(404).end("{}")
    } catch (error) {
      fs.appendFileSync(LOG, JSON.stringify({ error: String(error?.stack ?? error), url }) + "\n")
      res.destroy()
    }
  })
  .listen(8931, "127.0.0.1", () => console.log("model ready"))
