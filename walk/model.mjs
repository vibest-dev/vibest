import fs from "node:fs"
import http from "node:http"

const logFile = process.env.MODEL_LOG
const work = `${process.env.HOME}/shop`
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p?.text ?? "").join("\n") : "")
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
let n = 0
let overflowed = false

const call = (name, args) => [
  {
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          tool_calls: [
            { index: 0, id: `call_${++n}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
          ],
        },
        finish_reason: null,
      },
    ],
  },
  { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage },
]
const say = (content, reasoning) => [
  ...(reasoning
    ? [{ choices: [{ index: 0, delta: { role: "assistant", reasoning_content: reasoning }, finish_reason: null }] }]
    : []),
  { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
  { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
]

const steps = (mode, planFile) =>
  ({
    TOOLS: [
      ["bash", { command: "cat stock.js; echo hello-from-kilo", description: "Look" }],
      ["edit", { filePath: `${work}/stock.js`, oldString: "stock = 1", newString: "stock = 2" }],
      ["write", { filePath: `${work}/notes.md`, content: "Counted twice.\n" }],
      ["bash", { command: "ls; false", description: "Fail" }],
      ["read", { filePath: `${work}/dot.png` }],
    ],
    UNDO: [["write", { filePath: `${work}/undone.md`, content: "UNDONE-CONTENT\n" }]],
    REFUSE: [["write", { filePath: `${work}/secret.md`, content: "Not allowed.\n" }]],
    SLOW: [["bash", { command: "sleep 25; echo slept", description: "Wait" }]],
    ASK: [
      [
        "question",
        {
          questions: [
            {
              question: "Which color?",
              header: "Color",
              options: [
                { label: "Blue", description: "the sea" },
                { label: "Red", description: "fire" },
              ],
            },
          ],
        },
      ],
    ],
    PLAN: [
      ["write", { filePath: planFile, content: "# The plan\n\n1. Count the stock twice.\n" }],
      ["plan_exit", { path: planFile }],
    ],
  })[mode] ?? []

http
  .createServer((req, res) => {
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", async () => {
      const body = req.method === "POST" ? JSON.parse(Buffer.concat(chunks).toString()) : {}
      const messages = body.messages ?? []
      if (!messages.length) return res.end(JSON.stringify({ object: "list", data: [{ id: "m" }] }))
      let mode = "REPLY"
      let from = 0
      messages.forEach((m, i) => {
        const hit = m.role === "user" && [...text(m.content).matchAll(/MODE-([A-Z0-9]+)/g)].at(-1)
        if (hit) [mode, from] = [hit[1], i]
      })
      const done = messages.slice(from).filter((m) => m.role === "tool").length
      const planFile =
        JSON.stringify(messages).match(/\/[^\s"'`\\]*plans[^\s"'`\\]*\.md/)?.[0] ?? `${work}/.kilo/plans/p.md`
      const title = !body.tools?.length
      fs.appendFileSync(
        logFile,
        JSON.stringify({
          mode,
          model: body.model,
          done,
          title,
          system: JSON.stringify(messages.filter((m) => m.role === "system")).includes("vibest"),
          tools: body.tools?.length,
          users: messages
            .filter((m) => m.role === "user")
            .map((m) => text(m.content).slice(0, 300))
            .slice(-2),
          last: messages.at(-1)?.role === "tool" ? text(messages.at(-1).content).slice(0, 300) : undefined,
        }) + "\n",
      )
      if (!title && (mode === "400" || mode === "429")) {
        res.writeHead(Number(mode), { "content-type": "application/json", "retry-after-ms": "500" })
        return res.end(
          JSON.stringify({ error: { message: mode === "400" ? "bad request from fake" : "rate limit reached" } }),
        )
      }
      if (!title && mode === "OVERFLOW" && !overflowed) {
        overflowed = true
        res.writeHead(400, { "content-type": "application/json" })
        return res.end(
          JSON.stringify({ error: { message: "maximum context length exceeded", code: "context_length_exceeded" } }),
        )
      }
      const step = steps(mode, planFile)[done]
      const parts = title
        ? say("A title")
        : step
          ? call(...step)
          : say(`${mode.toLowerCase()}-done`, mode === "TOOLS" ? "thinking-about-it" : undefined)
      res.writeHead(200, { "content-type": "text/event-stream" })
      for (const part of parts)
        res.write(
          `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", ...part })}\n\n`,
        )
      res.end("data: [DONE]\n\n")
    })
  })
  .listen(8931, "127.0.0.1")
