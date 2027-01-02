import http from "node:http"
import fs from "node:fs"

const logPath = process.env.MODEL_LOG
const modeFile = process.env.MODE_FILE
const port = Number(process.env.PORT || 8765)

const log = (obj) => fs.appendFileSync(logPath, JSON.stringify({ t: Date.now(), ...obj }) + "\n")

const mode = () => {
  try {
    return fs.readFileSync(modeFile, "utf8").trim()
  } catch {
    return ""
  }
}

const textOf = (content) => {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content).slice(0, 400)
  return content
    .map((part) => {
      if (typeof part === "string") return part
      if (part?.type === "text" || part?.type === "input_text" || part?.type === "output_text") return part.text || ""
      if (part?.type === "image_url" || part?.type === "image" || part?.type === "input_image") return "[image]"
      return ""
    })
    .join("\n")
}

const hasImage = (content) => {
  if (!Array.isArray(content)) return false
  return content.some((part) => part?.type === "image_url" || part?.type === "image" || part?.type === "input_image")
}

const toolsOf = (body) => (body.tools || []).map((tool) => tool.function || tool).filter((tool) => tool?.name)

const propsOf = (tool) => Object.keys(tool?.parameters?.properties || {})

const pick = (keys, pattern, fallback) => keys.find((key) => pattern.test(key)) || fallback

const findTool = (tools, pattern) => tools.find((tool) => pattern.test(tool.name || ""))

let calls = 0

const chunk = (delta, finish) => ({
  choices: [{ index: 0, delta, finish_reason: finish }],
})

const doneChunk = (finish) => ({
  choices: [{ index: 0, delta: {}, finish_reason: finish }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
})

const send = (req, res, answer) => {
  const stream = answer.stream !== false
  if (!stream) {
    const message = { role: "assistant", content: answer.content ?? null }
    if (answer.reasoning) message.reasoning_content = answer.reasoning
    if (answer.tool) {
      message.tool_calls = [
        {
          id: answer.tool.id,
          type: "function",
          function: { name: answer.tool.name, arguments: JSON.stringify(answer.tool.args) },
        },
      ]
    }
    res.writeHead(200, { "content-type": "application/json" })
    res.end(
      JSON.stringify({
        id: "x",
        object: "chat.completion",
        created: 1,
        model: "m",
        choices: [{ index: 0, message, finish_reason: answer.tool ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    )
    return
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
  const write = (obj) =>
    res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", ...obj })}\n\n`)
  if (answer.reasoning) write(chunk({ role: "assistant", reasoning_content: answer.reasoning }, null))
  if (answer.tool) {
    write(
      chunk(
        {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: answer.tool.id,
              type: "function",
              function: { name: answer.tool.name, arguments: JSON.stringify(answer.tool.args) },
            },
          ],
        },
        null,
      ),
    )
    write(doneChunk("tool_calls"))
  } else {
    write(chunk({ role: "assistant", content: answer.content ?? "" }, null))
    write(doneChunk("stop"))
  }
  res.write("data: [DONE]\n\n")
  res.end()
}

const sleep = (ms, req) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    req.on("close", () => {
      clearTimeout(timer)
      resolve(true)
    })
  })

const answerFor = async (req, body) => {
    if (!Array.isArray(body.messages) && Array.isArray(body.input)) {
    body.messages = body.input.map((item) => ({ role: item.role || "user", content: item.content ?? item.text ?? "" }))
  }
  const messages = body.messages || []
  const tools = toolsOf(body)
  const last = messages.at(-1)
  const lastText = textOf(last?.content ?? last?.text)
  const users = messages
    .filter((message) => message.role === "user" || message.role === "tool" || message.role === "function")
    .map((message) => ({
      role: message.role,
      text: textOf(message.content ?? message.text).slice(0, 240),
      image: hasImage(message.content),
    }))
  const toolResults = messages.filter((message) => message.role === "tool" || message.role === "function" || message.tool_call_id).length
  const userText = [...users].reverse().find((message) => message.role === "user")?.text || lastText
  const summary = {
    path: req.url,
    stream: body.stream !== false,
    model: body.model,
    toolNames: tools.map((tool) => tool.name),
    toolProps: Object.fromEntries(tools.map((tool) => [tool.name, propsOf(tool)])),
    users,
    mode: mode(),
  }

  if (!fs.existsSync(`${logPath}.tools`) && tools.length) {
    fs.writeFileSync(
      `${logPath}.tools`,
      JSON.stringify(
        tools.map((tool) => ({ name: tool.name, props: propsOf(tool), required: tool.parameters?.required || [] })),
        null,
        2,
      ),
    )
  }

  const current = mode()
  if (current === "400") {
    log({ ...summary, error: 400 })
    return { error: 400 }
  }
  if (current === "429") {
    log({ ...summary, error: 429 })
    return { error: 429 }
  }

  const closed = userText.includes("CASE busy") || userText.includes("CASE stop") ? await sleep(userText.includes("CASE stop") ? 15000 : 8000, req) : false
  if (closed) {
    log({ ...summary, closed: true })
    return { closed: true }
  }

  const byName = (name) => tools.find((tool) => tool.name === name)
  const shell = byName("bash")
  const read = byName("view")
  const edit = byName("edit")
  const toolCall = (tool, args, label) => {
    const id = `call_${++calls}`
    log({ ...summary, tool: tool.name, args, reply: label })
    return { stream: body.stream !== false, tool: { id, name: tool.name, args } }
  }
  const say = (content, extra = {}) => {
    log({ ...summary, reply: content, ...extra })
    return { stream: body.stream !== false, content, reasoning: extra.reasoning }
  }

  const shellArgs = (command) => {
    const keys = propsOf(shell)
    const args = { [pick(keys, /command|cmd|script/i, "command")]: command }
    return args
  }

  if (userText.includes("CASE tools") || userText.includes("CASE busy")) {
    if (toolResults === 0) {
      if (!shell) return say("no-shell-tool")
      return toolCall(shell, shellArgs(userText.includes("CASE busy") ? "echo BUSY-TOOL" : "echo SHELL-OK"), "shell")
    }
    if (userText.includes("CASE busy")) return say("busy-done")
    if (toolResults === 1) {
      if (!read) return say("no-read-tool")
      return toolCall(read, { path: "note.txt" }, "read")
    }
    if (toolResults === 2) {
      if (!edit) return say("no-edit-tool")
      return toolCall(edit, { path: "note.txt", old_str: "original line", new_str: "edited line" }, "edit")
    }
    return say("tools-done")
  }

  if (userText.includes("CASE deny") || userText.includes("CASE fail")) {
    const toolText = messages
      .filter((message) => message.role === "tool" || message.tool_call_id)
      .map((message) => textOf(message.content))
      .join("\n")
    if (toolText) return say(toolText.includes("MARKER-DENY") ? "ran-anyway" : "blocked-ack")
    if (!shell) return say("no-shell-tool")
    return toolCall(shell, shellArgs("echo MARKER-DENY"), "deny-shell")
  }

  if (userText.includes("CASE ask")) {
    const toolText = messages.filter((m) => m.role === "tool" || m.tool_call_id).map((m) => textOf(m.content)).join("\n")
    if (toolText) return say("asked:" + toolText.slice(0, 200))
    const ask = byName("ask_user")
    if (!ask) return say("no-ask-tool")
    const full = (body.tools || []).map((t) => t.function || t).find((t) => t.name === "ask_user")
    log({ askSchema: full })
    const value = (s, k) => s.enum?.[0] ?? (s.type === "array" ? [value(s.items || {}, k), "Blue"] : s.type === "boolean" ? true : s.type === "number" || s.type === "integer" ? 1 : s.type === "object" ? Object.fromEntries(Object.entries(s.properties || { color: { type: "string" } }).map(([n, p]) => [n, value(p, n)])) : k === "question" || k === "message" ? "Which color?" : "Red")
    return toolCall(ask, value(full.parameters, ""), "ask")
  }

  if (userText.includes("CASE think")) return say("think-ack", { reasoning: "THINK-LINE" })
  if (userText.includes("CASE start")) return say("hello-start")
  if (userText.includes("CASE second")) return say("hello-second")
  if (userText.includes("CASE env")) return say("hello-env")
  if (userText.includes("CASE resume")) return say("resume-ack")
  if (userText.includes("queued-while-busy")) return say("queued-ack")
  if (userText.includes("enter-while-busy")) return say("enter-ack")
  if (userText.includes("after-stop")) return say("after-ack")
  return say(`unmatched:${userText.slice(0, 80)}`)
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET") {
    log({ path: req.url, get: true })
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ data: [{ id: "m", object: "model" }] }))
    return
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 30_000_000) {
      res.writeHead(413)
      res.end()
      return
    }
    chunks.push(chunk)
  }
  let body = {}
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
  } catch {
    log({ path: req.url, badJson: true, bytes: size })
    res.writeHead(400)
    res.end('{"error":{"message":"bad json"}}')
    return
  }
  try {
    const answer = await answerFor(req, body)
    if (answer.closed) return
    if (answer.error === 400) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: { message: "scripted 400: the model rejected this request", type: "invalid_request_error" } }))
      return
    }
    if (answer.error === 429) {
      res.writeHead(429, { "content-type": "application/json", "retry-after": "1" })
      res.end(
        JSON.stringify({
          error: {
            message: "scripted 429: rate limit. Try again at 2027-06-01 00:00:00 UTC.",
            type: "rate_limit_error",
            resets_at: "2027-06-01T00:00:00Z",
          },
        }),
      )
      return
    }
    if ((req.url || "").includes("/responses")) {
      const text = answer.content || ""
      if (body.stream === true) {
        res.writeHead(200, { "content-type": "text/event-stream" })
        const item = answer.tool
          ? { type: "function_call", id: answer.tool.id, call_id: answer.tool.id, name: answer.tool.name, arguments: JSON.stringify(answer.tool.args) }
          : { type: "message", role: "assistant", content: [{ type: "output_text", text }] }
        res.write(`event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", item })}\n\n`)
        res.write(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { id: "resp_x", status: "completed", output: [item] } })}\n\n`)
        res.end()
      } else {
        const output = answer.tool
          ? [{ type: "function_call", id: answer.tool.id, call_id: answer.tool.id, name: answer.tool.name, arguments: JSON.stringify(answer.tool.args) }]
          : [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }]
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ id: "resp_x", object: "response", status: "completed", output }))
      }
      return
    }
    send(req, res, answer)
  } catch (error) {
    log({ path: req.url, crash: String(error) })
    res.writeHead(500)
    res.end()
  }
})

server.listen(port, "127.0.0.1", () => log({ listening: port }))