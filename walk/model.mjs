import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG
let n = 0
let first = true

const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join(""))

const FORM =
  '<form><p>Before I go on</p><label>Which color? <select name="color"><option value="Blue">Blue</option><option value="Red">Red</option></select></label></form>'

const answer = (body) => {
  const messages = body.messages ?? []
  if (/Ephemeral side-channel|<title-request|<composer-prediction|<job-caption/.test(textOf(messages.at(-1) ?? {})))
    return { text: "Walk" }
  const at = messages.findLastIndex((m) => m.role === "user" && textOf(m).includes("WALK"))
  const asked = at < 0 ? "" : textOf(messages[at])
  const done = messages.slice(at + 1).filter((m) => m.role === "tool").length
  if (asked.includes("WALK_ERROR"))
    return { status: 400, error: { message: "the scripted model is broken", type: "invalid_request_error" } }
  if (asked.includes("WALK_LIMIT"))
    return {
      status: 429,
      error: { message: "You have hit your usage limit", type: "usage_limit_reached", code: "usage_limit_reached" },
    }
  const call = (name, args) => ({ tool: name, args })
  if (asked.includes("WALK_TOOLS")) {
    const steps = [
      call("read", { path: "stock.js" }),
      call("edit", { input: "@@:open stock.js\n@@:find\nexport const stock = 1\n@@:rep\nexport const stock = 2\n" }),
      call("bash", { command: "echo hello-from-omp; ls; false" }),
      call("write", { path: "notes.md", content: "Counted twice.\n" }),
      call("grep", { pattern: "stock", path: "." }),
      call("glob", { path: "*.js" }),
      call("read", { path: "noise.png" }),
    ]
    return done < steps.length ? steps[done] : { text: "The tools are done.", think: "All seven ran." }
  }
  if (asked.includes("WALK_PLAN")) {
    if (done === 0) return call("write", { path: "local://stock-plan.md", content: "# Plan\n\nCount the stock twice." })
    if (done > 1) return { text: "The plan is written." }
    return (body.tools ?? []).some((t) => t.function?.name === "propose")
      ? call("propose", { title: "stock" })
      : call("bash", { command: "propose stock" })
  }
  if (asked.includes("WALK_TWO"))
    return done === 0
      ? call("edit", {
          input:
            "@@:open stock.js\n@@:find\nexport const stock = 2\n@@:rep\nexport const stock = 3\n@@:open kept.js\n@@:find\nexport const kept = 1\n@@:rep\nexport const kept = 2\n",
        })
      : { text: "The edit was tried." }
  if (asked.includes("WALK_ASK")) return done === 0 ? call("ask", { html: FORM }) : { text: "Thanks for the color." }
  if (asked.includes("WALK_SLOW"))
    return done === 0 ? call("bash", { command: "sleep 25; echo slept" }) : { text: "The slow one is done." }
  return { text: `Answer to: ${asked.slice(-60)}` }
}

const chunk = (o) =>
  `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", ...o })}\n\n`
const delta = (d, finish = null) => chunk({ choices: [{ index: 0, delta: d, finish_reason: finish }] })

http
  .createServer((req, res) => {
    let raw = ""
    req.on("data", (c) => (raw += c))
    req.on("end", () => {
      if (req.method !== "POST") return res.writeHead(200, { "content-type": "application/json" }).end('{"data":[]}')
      const body = JSON.parse(raw || "{}")
      if (first && body.tools) {
        first = false
        fs.writeFileSync(`${LOG}.tools.json`, JSON.stringify(body.tools, null, 1))
      }
      const got = answer(body)
      fs.appendFileSync(
        LOG,
        `${JSON.stringify({ url: req.url, model: body.model, last: (body.messages ?? []).slice(-2), got })}\n`,
      )
      if (got.status)
        return res
          .writeHead(got.status, { "content-type": "application/json" })
          .end(JSON.stringify({ error: got.error }))
      res.writeHead(200, { "content-type": "text/event-stream" })
      if (got.tool) {
        res.write(delta({ role: "assistant", reasoning_content: "I use a tool." }))
        res.write(
          delta({
            tool_calls: [
              {
                index: 0,
                id: `call_${++n}`,
                type: "function",
                function: { name: got.tool, arguments: JSON.stringify(got.args) },
              },
            ],
          }),
        )
        res.write(delta({}, "tool_calls"))
      } else {
        if (got.think) res.write(delta({ role: "assistant", reasoning_content: got.think }))
        res.write(delta({ role: "assistant", content: got.text }))
        res.write(delta({}, "stop"))
      }
      res.end(
        chunk({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) +
          "data: [DONE]\n\n",
      )
    })
  })
  .listen(8931, "127.0.0.1")
