import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG
const SHOP = process.env.SHOP
let n = 0

const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join("\n"))

const answer = (body) => {
  const messages = body.messages ?? []
  if (!body.tools) return { text: "ok" }
  const at = messages.findLastIndex((m) => m.role === "user" && textOf(m).includes("WALK"))
  const asked = at < 0 ? "" : textOf(messages[at]).slice(textOf(messages[at]).lastIndexOf("WALK"))
  const done = messages.slice(at + 1).filter((m) => m.role === "tool").length
  if (asked.startsWith("WALK_ERROR"))
    return { status: 400, error: { message: "the scripted model is broken", type: "invalid_request_error" } }
  if (asked.startsWith("WALK_LIMIT"))
    return { status: 429, error: { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" } }
  const call = (name, args) => ({ tool: name, args })
  const file = (name) => `${SHOP}/${name}`
  if (asked.startsWith("WALK_TOOLS")) {
    const steps = [
      call("read_file", { file_path: file("stock.js") }),
      call("edit", { file_path: file("stock.js"), old_string: "export const stock = 1", new_string: "export const stock = 2" }),
      call("run_shell_command", { command: "echo hello-from-qwen; ls; false", is_background: false }),
      call("write_file", { file_path: file("notes.md"), content: "Counted twice.\n" }),
      call("grep_search", { pattern: "stock" }),
      call("glob", { pattern: "*.js" }),
      call("read_file", { file_path: file("noise.png") }),
      call("todo_write", { todos: [{ id: "1", content: "Count the stock", status: "completed" }, { id: "2", content: "Tell the shop", status: "in_progress" }] }),
    ]
    return done < steps.length ? steps[done] : { text: "The tools are done.", think: "All of them ran." }
  }
  if (asked.startsWith("WALK_ASK"))
    return done === 0
      ? call("ask_user_question", { questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Blue", description: "Calm" }, { label: "Red", description: "Loud" }] }] })
      : { text: "Thanks for the color." }
  if (asked.startsWith("WALK_PLAN"))
    return done === 0 ? call("enter_plan_mode", {}) : done === 1 ? call("exit_plan_mode", { plan: "1. Count the stock." }) : { text: "The plan is settled." }
  if (asked.startsWith("WALK_GUARD")) return done === 0 ? call("run_shell_command", { command: "vibest harness hook qwen guard", is_background: false }) : { text: "I saw the guard." }
  if (asked.startsWith("WALK_SLOW"))
    return done === 0 ? call("run_shell_command", { command: "node -e \"setTimeout(()=>console.log('slept'),25000)\"", is_background: false }) : { text: "The slow one is done." }
  if (asked.startsWith("WALK_HOLD")) return { text: "Held long enough.", hold: 25000 }
  return { text: `Answer to: ${asked.slice(0, 80)}` }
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
      if (body.tools) fs.writeFileSync(`${LOG}.tools.json`, JSON.stringify(body.tools, null, 1))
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
      setTimeout(() => {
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
      }, got.hold ?? 0)
    })
  })
  .listen(8931, "127.0.0.1")