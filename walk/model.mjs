// A model that only repeats a script, for trying Vibest without an account. It speaks the two protocols that Pi, OpenCode,
// Grok Build and Claude Code use.
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const FOURTH = process.env.NO_GROK ? "opencode" : "grok"

// In the order of the plan. They are started from the last to the first, so the panel shows them in this order.
const HELPERS = [
  {
    title: "Cart",
    issue: 1,
    harness: "claude",
    branch: "fix/cart-stock",
    prompt: "Checkout is slow. The cart asks for the stock of one plant at a time. Ask for all of them at once.",
    steps: ["cat src/cart.js src/stock.js", "npm test", "vibest issue update 1 --status in_review"],
    report: "Ten plants now take 0.3 seconds instead of 3, and all tests pass. The branch is fix/cart-stock.",
  },
  {
    title: "Payment",
    issue: 2,
    harness: "pi",
    branch: "fix/payment-session",
    prompt: "Checkout is slow. The payment signs in again for every order. Keep the session.",
    steps: ["cat src/payment.js", "npm test", "vibest issue update 2 --status in_review"],
    report: "The payment keeps its session, which saves one request for each order. The branch is fix/payment-session.",
  },
  {
    title: "Checkout page",
    issue: 3,
    harness: "opencode",
    branch: "feat/progress",
    prompt: "Checkout is slow. Show the person the progress while an order is on its way.",
    steps: ["cat src/checkout.js", "npm test"],
  },
  {
    title: "Delivery day",
    issue: 4,
    harness: "claude",
    branch: "feat/delivery-day",
    prompt: "People come back to the checkout to look for the delivery day. Show it before they pay.",
    steps: ["cat src/checkout.js"],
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
  {
    title: "Order emails",
    issue: 5,
    harness: FOURTH,
    branch: "fix/email-queue",
    prompt: "Checkout is slow. It waits until the order email is sent. Send it after the answer.",
    steps: ["cat src/server.js", "npm test"],
  },
  {
    title: "Speed test",
    issue: 6,
    harness: "pi",
    branch: "test/checkout-speed",
    prompt: "Checkout was slow for weeks before somebody saw it. Write a test that fails above one second.",
    steps: ["ls test", "cat test/checkout.test.js"],
  },
]

const ASKED = /Find the causes and have them fixed/
const PLAN = /What is the plan, and what is done/

// Step 12 of the first-start walk: two agents that only read, then a short summary.
const READERS = [
  {
    title: "organised",
    prompt: "Find out how this project is organised.",
    report: "The project is a small shop with a README and one commit.",
  },
  {
    title: "started",
    prompt: "Find out how to get started with this project.",
    report: "Start by reading the README.",
  },
]
const FIRST = /start two agents that only read this project/
const SUMMARY =
  "Both agents read the project. One found a small shop with a README. The other said to start from that README."

const ANSWER = `Six agents, one for each cause:

1. Cart: ask for all stock at once
2. Payment: keep the session
3. Checkout page: show the progress
4. Delivery day: show it earlier
5. Order emails: send them afterwards
6. Speed test: fail above one second

Cart is done: 0.3 seconds instead of 3, and all tests pass.

Delivery day has a question for you.`

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
const text = (m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? ""))
const results = (m) => (Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_result").length : 0)

const next = (all, system) => {
  const said = all.filter((m) => m.role === "user").map(text)
  const ran = all.reduce((n, m) => n + (m.role === "tool" ? 1 : m.role === "user" ? results(m) : 0), 0)
  const helper = HELPERS.find((h) => said.some((s) => s.includes(h.prompt)))

  if (helper !== undefined) {
    const steps = [`git switch -c ${helper.branch}`, ...helper.steps]
    const send = /(vibest send (?:--environment [0-9a-f-]{36} )?ses_[0-9A-Za-z]{26}) -- '<message>'/.exec(
      system + all.map(text).join("\n"),
    )?.[1]

    if (ran < steps.length) return { run: steps[ran], wait: 700 }
    if (helper.report !== undefined)
      return ran === steps.length && send !== undefined
        ? { run: `${send} -- ${quote(helper.report)}`, wait: 1000 }
        : { say: helper.report }
    if (helper.ask !== undefined)
      return ran === steps.length ? { question: helper.ask, wait: 1000 } : { say: "It will show there." }

    return { hold: true }
  }

  const reader = READERS.find((h) => said.some((s) => s.includes(h.prompt)))
  if (reader !== undefined) {
    const send = /(vibest send (?:--environment [0-9a-f-]{36} )?ses_[0-9A-Za-z]{26}) -- '<message>'/.exec(
      system + all.map(text).join("\n"),
    )?.[1]
    if (ran === 0) return { run: "ls", wait: 400 }
    if (ran === 1 && send !== undefined) return { run: `${send} -- ${quote(reader.report)}`, wait: 800 }
    return { say: reader.report }
  }

  if (said.some((s) => FIRST.test(s))) {
    if (ran === 0)
      return {
        say: "I'll start two agents that only read this project.",
        run: READERS.map(
          (h) => `vibest run --detach --harness pi --title ${quote(h.title)} -- ${quote(h.prompt)}`,
        ).join(" && "),
      }
    if (READERS.every((h) => said.some((s) => s.includes(h.report)))) return { say: SUMMARY, wait: 400 }
    return { say: "Both agents are reading the project." }
  }

  if (PLAN.test(said.at(-1) ?? "")) return { say: ANSWER, wait: 600 }
  if (!said.some((s) => ASKED.test(s))) return { say: "Hello. Tell me what to do in this project." }
  if (ran === 0)
    return {
      say: "I'll start one agent for each cause.",
      run: HELPERS.toReversed()
        .map((h) => `vibest run --harness ${h.harness} --issue ${h.issue} --title ${quote(h.title)} ${quote(h.prompt)}`)
        .join(" &&\n"),
    }

  return { say: "All six are at work." }
}

// The tool that runs a shell command, whatever a program calls it, with something in each field it demands.
const shell = (tools) => {
  const known = tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? {}

    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })
  const able = known.filter((t) => t.fields.command !== undefined)

  return able.find((t) => /^(bash|shell|run_terminal)/i.test(t.name)) ?? able[0]
}
const filled = (tool, command) =>
  Object.fromEntries(
    [...new Set(["command", ...tool.required])].map((name) => {
      const type = tool.fields[name]?.type

      return [
        name,
        name === "command"
          ? command
          : type === "boolean"
            ? false
            : type === "number" || type === "integer"
              ? 60000
              : "Run a command",
      ]
    }),
  )

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const openai = async (response, body, { say = "", run, hold }, tool) => {
  const id = `call_${body.messages.length}`
  const call = run && [
    { index: 0, id, type: "function", function: { name: tool.name, arguments: JSON.stringify(filled(tool, run)) } },
  ]
  const base = { id: "x", created: 1, model: body.model ?? "local" }
  const usage = { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 }
  const finish = run ? "tool_calls" : "stop"

  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify({
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: say, ...(call && { tool_calls: call }) },
            finish_reason: finish,
          },
        ],
        usage,
      }),
    )
    return
  }

  const line = (delta, reason = null, more = {}) =>
    response.write(
      `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`,
    )
  response.writeHead(200, { "content-type": "text/event-stream" })
  line({ role: "assistant", content: "" })
  while (hold && !response.destroyed) {
    line({ content: "" })
    await sleep(5000)
  }
  if (response.destroyed) return
  for (const part of say.match(/\S+\s*/g) ?? []) {
    line({ content: part })
    await sleep(15)
  }
  if (call) line({ tool_calls: call })
  line({}, finish, { usage })
  response.end("data: [DONE]\n\n")
}

const anthropic = async (response, body, { say, run, question, hold }, tool) => {
  const content = [
    ...(say ? [{ type: "text", text: say }] : []),
    ...(run
      ? [{ type: "tool_use", id: `toolu_${body.messages.length}`, name: tool.name, input: filled(tool, run) }]
      : []),
    ...(question
      ? [
          {
            type: "tool_use",
            id: `toolu_${body.messages.length}`,
            name: "AskUserQuestion",
            input: { questions: [question] },
          },
        ]
      : []),
  ]
  const stop = run || question ? "tool_use" : "end_turn"
  const message = {
    id: `msg_${body.messages.length}`,
    type: "message",
    role: "assistant",
    model: body.model,
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 80 },
  }

  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(message))
    return
  }

  const event = (type, data = {}) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  response.writeHead(200, { "content-type": "text/event-stream" })
  event("message_start", { message: { ...message, content: [], stop_reason: null } })
  while (hold && !response.destroyed) {
    event("ping")
    await sleep(5000)
  }
  if (response.destroyed) return
  content.forEach((block, index) => {
    const isText = block.type === "text"
    event("content_block_start", {
      index,
      content_block: isText ? { type: "text", text: "" } : { ...block, input: {} },
    })
    event("content_block_delta", {
      index,
      delta: isText
        ? { type: "text_delta", text: block.text }
        : { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
    })
    event("content_block_stop", { index })
  })
  event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 80 } })
  event("message_stop")
  response.end()
}

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    const url = new URL(request.url, "http://x")
    const json = (value) => {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify(value))
    }

    if (request.method !== "POST") return json({ object: "list", data: [{ id: "local", object: "model" }] })
    if (url.pathname.endsWith("/count_tokens")) return json({ input_tokens: 1200 })

    const body = JSON.parse(raw || "{}")
    const { messages = [], tools = [] } = body
    const speaks = url.pathname.endsWith("/messages") ? "anthropic" : "openai"
    const system = [body.system ?? "", ...messages.filter((m) => m.role === "system" || m.role === "developer")]
      .map((s) => (typeof s === "string" ? s : text(s) + JSON.stringify(s)))
      .join("\n")
    const tool = shell(tools)
    // A request without a shell tool is a side question, such as a title for the conversation.
    const answer = tool === undefined ? { say: "Hello. Tell me what to do in this project." } : next(messages, system)
    fs.appendFileSync(
      LOG,
      JSON.stringify({
        at: new Date().toISOString(),
        path: url.pathname,
        tool: tool?.name,
        last: messages.at(-1)?.role,
        text: text(messages.at(-1)).slice(-400),
        answer,
      }) + "\n",
    )
    await sleep(answer.wait ?? 100)
    await (speaks === "anthropic" ? anthropic : openai)(response, body, answer, tool)
  })
  .listen(8931, "127.0.0.1", () => console.log("model on 127.0.0.1:8931"))
