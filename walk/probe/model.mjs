import fs from "node:fs"
import http from "node:http"

const [portFile, logFile] = process.argv.slice(2)
const work = "/tmp/probe/work"
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p?.text ?? "").join("\n") : "")
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
let n = 0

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
      ["bash", { command: "echo hi; exit 3", description: "Fail on purpose" }],
      ["write", { filePath: `${work}/new.txt`, content: "one\ntwo\n" }],
      ["edit", { filePath: `${work}/note.txt`, oldString: "hello", newString: "hello\nthere" }],
      ["read", { filePath: `${work}/dot.png` }],
      ["glob", { pattern: "*.txt" }],
      ["grep", { pattern: "hello" }],
      [
        "todowrite",
        {
          todos: [
            { content: "Measure", status: "in_progress", priority: "high" },
            { content: "Report", status: "pending", priority: "low" },
          ],
        },
      ],
    ],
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
      ["write", { filePath: planFile, content: "# The plan\n\n1. Do it.\n" }],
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
          done,
          title,
          planFile,
          tools: body.tools?.map((t) => t.function.name),
          system: text(messages[0].content).includes("VIBEST-SYSTEM"),
          skill: JSON.stringify(body).includes("probe-skill"),
          users: messages
            .filter((m) => m.role === "user")
            .map((m) => text(m.content).slice(0, 120))
            .slice(-3),
        }) + "\n",
      )
      if (!title && (mode === "400" || mode === "429")) {
        res.writeHead(Number(mode), { "content-type": "application/json", "retry-after-ms": "500" })
        return res.end(
          JSON.stringify({ error: { message: mode === "400" ? "bad request from fake" : "rate limit reached" } }),
        )
      }
      if (mode === "HOLD") await wait(6000)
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
  .listen(0, "127.0.0.1", function () {
    fs.writeFileSync(portFile, String(this.address().port))
  })
