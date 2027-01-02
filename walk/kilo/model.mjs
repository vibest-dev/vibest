import http from "http"
import fs from "fs"

const portFile = process.argv[2]
const logFile = process.argv[3]
const work = process.env.WORK || "/tmp/kilo-walk/work"
const note = work + "/note.txt"

function log(obj) {
  fs.appendFileSync(logFile, JSON.stringify({ t: Date.now(), ...obj }) + "\n")
}

function stringsOf(content) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((part) => {
      if (typeof part === "string") return part
      if (!part || typeof part !== "object") return ""
      return part.text || part.content || ""
    })
    .join("\n")
}

function modeOf(messages) {
  let mode = ""
  for (const message of messages || []) {
    const hit = stringsOf(message.content).match(/MODE-[A-Z0-9]+/)
    if (hit) mode = hit[0]
  }
  return mode
}

function toolResults(messages) {
  let count = 0
  for (const message of messages || []) {
    if (message.role === "tool") count++
    if (!Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part && (part.type === "tool-result" || part.type === "tool_result")) count++
    }
  }
  return count
}

function sleep(ms, req) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    req.on("close", () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

let call = 0

async function stream(req, res, parts, gap) {
  if (req.destroyed) return
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  })
  for (const part of parts) {
    if (req.destroyed) return
    res.write(
      `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", ...part })}\n\n`,
    )
    if (gap) await sleep(gap, req)
  }
  if (!req.destroyed) {
    res.write("data: [DONE]\n\n")
    res.end()
  }
}

function textParts(text) {
  return [
    { choices: [{ index: 0, delta: { reasoning_content: "thinking-about-it" }, finish_reason: null }] },
    { choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] },
    {
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    },
  ]
}

function toolParts(name, args) {
  call += 1
  return [
    {
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_" + name + "_" + call,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    },
  ]
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString("utf8")
  try {
    return JSON.parse(raw)
  } catch {
    return { unparsed: raw.slice(0, 300) }
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET") {
    log({ path: req.url, method: "GET" })
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ object: "list", data: [{ id: "m" }] }))
    return
  }

  const body = await readBody(req)
  const messages = body.messages || []
  const mode = modeOf(messages)
  const tools = Array.isArray(body.tools) ? body.tools.length : 0
  const results = toolResults(messages)
  const user = messages.filter((message) => message.role === "user").map((message) => stringsOf(message.content))
  log({
    path: req.url,
    mode: mode || "-",
    tools,
    results,
    roles: messages.map((message) => message.role),
    user: (user[user.length - 1] || "").slice(0, 180),
  })

  if (!body.messages) {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ object: "list", data: [{ id: "m" }] }))
    return
  }

  if (mode === "MODE-400") {
    res.writeHead(400, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: { message: "bad request from fake", type: "invalid_request_error" } }))
    return
  }

  if (mode === "MODE-429") {
    res.writeHead(429, {
      "content-type": "application/json",
      "retry-after": "2",
      "retry-after-ms": "2000",
    })
    res.end(JSON.stringify({ error: { message: "rate limit reached", type: "rate_limit_error" } }))
    return
  }

  if (mode === "MODE-HOLD") {
    await sleep(12000, req)
    if (req.destroyed) return
    await stream(req, res, textParts("hold-done"))
    return
  }

  if (mode === "MODE-SLOW") {
    await sleep(6000, req)
    if (req.destroyed) return
    await stream(req, res, textParts("slow-done"), 400)
    return
  }

  if (mode === "MODE-TOOLS" && tools > 0) {
    if (results <= 0) {
      await stream(req, res, toolParts("bash", { command: "echo hi-from-bash" }))
      return
    }
    if (results === 1) {
      await stream(req, res, toolParts("read", { filePath: note }))
      return
    }
    if (results === 2) {
      await stream(req, res, toolParts("edit", { filePath: note, oldString: "hello", newString: "hello-edited" }))
      return
    }
    await stream(req, res, textParts("tools-done"))
    return
  }

  await stream(req, res, textParts(mode === "MODE-TOOLS" ? "title-ok" : "reply-ok"))
})

server.listen(0, "127.0.0.1", () => {
  const port = server.address().port
  fs.writeFileSync(portFile, String(port))
  log({ listening: port })
})
