import fs from "node:fs"
import http from "node:http"

const log = (o) => fs.appendFileSync(process.env.MODEL_LOG, JSON.stringify(o) + "\n")
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? (p.type?.includes("image") ? "[image]" : "")).join("\n") : "")
let calls = 0

const ASK = {
  message: "Which color?",
  requestedSchema: { properties: { color: { type: "string", title: "Color", enum: ["Red", "Blue"] } }, required: ["color"] },
}

const answer = async (req, messages) => {
  const at = messages.findLastIndex((m) => m.role === "user")
  const said = textOf(messages[at]?.content)
  const results = messages.slice(at + 1).filter((m) => m.role === "tool")
  const call = (name, args) => ({ tool: { id: "call_" + ++calls, name, args } })
  const word = said.match(/WALK[A-Z_]*[^\n<]*/g)?.at(-1) ?? said.slice(-60)

  log({ said: said.slice(0, 600), results: results.map((r) => textOf(r.content).slice(0, 300)) })

  if (said.includes("WALK_LOOK")) return results.length ? { content: "Looked." } : call("view", { path: process.env.SHOP + "/pic.png" })
  if (said.includes("WALK_PLAN")) return results.length ? { content: "Plan done." } : call("exit_plan_mode", { summary: "PLAN-LINE one\nPLAN-LINE two" })
  if (said.includes("WALK_PARTIAL")) return { partial: true, content: "Partial words of " + word }
  if (said.includes("WALK_SLEEP")) return results.length ? { content: "Slept." } : call("bash", { command: "sleep 30", description: "Sleep" })
  if (said.includes("WALK_LIMIT")) return { status: 429 }
  if (said.includes("WALK_ERROR")) return { status: 400 }
  if (said.includes("WALK_SLOW")) {
    const gone = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 25000)
      req.socket.once("close", () => (clearTimeout(timer), resolve(true)))
    })
    if (gone) return { gone }
    return { content: "Slow answer to " + word }
  }
  if (said.includes("WALK_TOOLS")) {
    const steps = [
      call("bash", { command: "echo SHELL-OK", description: "Print a line" }),
      call("view", { path: process.env.SHOP + "/note.txt" }),
      call("edit", { path: process.env.SHOP + "/note.txt", old_str: "original line", new_str: "edited line" }),
    ]
    return steps[results.length] ?? { reasoning: "THINK-LINE", content: "The note is edited." }
  }
  if (said.includes("WALK_ASK")) {
    if (!results.length) return call("ask_user", ASK)
    await new Promise((resolve) => setTimeout(resolve, 8000))
    return { content: "The tool said: " + textOf(results[0].content) }
  }
  if (said.includes("WALK_GUARD")) {
    if (results.length) return { content: "The tool said: " + textOf(results[0].content) }
    await new Promise((resolve) => setTimeout(resolve, 20000))
    return call("bash", { command: "touch " + process.env.SHOP + "/ran-without-vibestd", description: "Touch a file" })
  }
  return { content: "Answer to " + word }
}

http
  .createServer(async (req, res) => {
    if (req.method === "GET") return res.end(JSON.stringify({ data: [{ id: "m", object: "model" }] }))
    let body = ""
    for await (const c of req) body += c
    const parsed = JSON.parse(body)
    log({ tools: (parsed.tools ?? []).map((t) => t.function?.name ?? t.name) })
    const a = await answer(req, parsed.messages ?? [])
    if (a.gone) return
    if (a.status) {
      res.writeHead(a.status, { "content-type": "application/json", "retry-after": "1" })
      return res.end(
        JSON.stringify({
          error:
            a.status === 429
              ? { message: "scripted 429: rate limit.", type: "rate_limit_error", resets_at: "2027-06-01T00:00:00Z" }
              : { message: "scripted 400: the model rejected this request", type: "invalid_request_error" },
        }),
      )
    }
    res.writeHead(200, { "content-type": "text/event-stream" })
    const write = (delta, finish_reason = null) =>
      res.write(
        "data: " + JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason }] }) + "\n\n",
      )
    if (a.reasoning) write({ role: "assistant", reasoning_content: a.reasoning })
    if (a.tool) {
      write({
        role: "assistant",
        tool_calls: [{ index: 0, id: a.tool.id, type: "function", function: { name: a.tool.name, arguments: JSON.stringify(a.tool.args) } }],
      })
      write({}, "tool_calls")
    } else {
      write({ role: "assistant", content: a.content })
      if (a.partial) await new Promise((resolve) => setTimeout(resolve, 30000))
      write({}, "stop")
    }
    res.end("data: [DONE]\n\n")
  })
  .listen(8931, "127.0.0.1")
