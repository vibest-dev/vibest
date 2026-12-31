// Scripted OpenAI-compatible model for Round 48 Android less-is-more walk.
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const textOf = (m) => {
  if (!m) return ""
  if (typeof m.content === "string") return m.content
  if (Array.isArray(m.content)) {
    return m.content.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("\n")
  }
  return ""
}

const known = (tools = []) =>
  tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? {}
    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })

const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))
const command = (tool) => field(tool, /^command(_?line)?$/i)

const filled = (tool, given, words = "Run a command") =>
  Object.fromEntries(
    [...new Set([...Object.keys(given), ...tool.required, ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name))])].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
      return [name, given[name] ?? (type === "boolean" ? false : type === "number" || type === "integer" ? 60000 : type === "array" ? [] : words)]
    }),
  )

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.write !== undefined) {
    const tool = able.find((t) => /^(write|write_file|create_file)$/i.test(t.name))
    if (tool) {
      const pathField = field(tool, /^path|file_?path$/i) ?? "path"
      const contentField = field(tool, /^content|text$/i) ?? "content"
      return { name: tool.name, input: filled(tool, { [pathField]: step.write.path, [contentField]: step.write.content }, step.words) }
    }
  }
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  return undefined
}

const decide = (messages) => {
  const last = messages.at(-1)
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const u = textOf(lastUser)
  const toolCount = messages.filter((m) => m.role === "tool").length

  if (last?.role === "tool") {
    const t = textOf(last)
    if (/Prepare winter bookshop/i.test(u)) {
      if (toolCount === 1) {
        return {
          shell: 'vibest run --harness pi --title "Shelf Helper" -- "Check mystery shelf order and ask about restock." | tee /tmp/shelf-helper.json && grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shelf-helper.json | head -n1 > /tmp/shelf-helper && echo helper_started',
          words: "Start Shelf Helper",
        }
      }
      if (/helper_started/.test(t)) {
        return { say: "Updated `catalog.md` and started Shelf Helper to verify the mystery shelf." }
      }
      return { say: "Bookshop prep complete." }
    }
    if (/Check mystery shelf order/i.test(u)) {
      return { say: "Opened a question about restocking winter mystery titles." }
    }
    return { say: "ok" }
  }

  if (/Prepare winter bookshop/i.test(u)) {
    return {
      write: {
        path: "catalog.md",
        content: "# Bookshop Catalog\n\n- Winter Mystery Pack — £18.00\n- Illustrated Botanical Guide — £24.00\n- Children's Reading Club Pass — £12.00\n",
      },
      words: "Update catalog.md",
    }
  }
  if (/Check mystery shelf order/i.test(u)) {
    return {
      shell: "vibest attention open 'Restock 12 copies of Winter Mystery Pack?' --issue 1",
      words: "Ask about mystery restock",
    }
  }
  return { say: "ok" }
}

const server = http.createServer((req, res) => {
  if (req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ object: "list", data: [{ id: "local", object: "model" }, { id: "local-large", object: "model" }] }))
    return
  }
  let body = ""
  req.on("data", (chunk) => (body += chunk))
  req.on("end", () => {
    const data = JSON.parse(body || "{}")
    const step = decide(data.messages || [])
    const call = callOf(step, data.tools || [])
    fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), n: data.messages?.length ?? 0, step: call ? call.name : step.say?.slice(0, 80) }) + "\n")
    if (data.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
      const send = (delta, finish = null) => {
        const chunk = { id: "cmpl-r48", object: "chat.completion.chunk", model: data.model || "local", choices: [{ index: 0, delta, finish_reason: finish }] }
        res.write(`data: ${JSON.stringify(chunk)}\n\n`)
      }
      if (call) {
        send({ role: "assistant", tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }] })
        send({}, "tool_calls")
      } else {
        send({ role: "assistant", content: step.say ?? "ok" })
        send({}, "stop")
      }
      res.write("data: [DONE]\n\n")
      res.end()
      return
    }
    res.writeHead(200, { "content-type": "application/json" })
    const message = call
      ? { role: "assistant", content: null, tool_calls: [{ id: `call_${Date.now()}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }] }
      : { role: "assistant", content: step.say ?? "ok" }
    res.end(JSON.stringify({ id: "cmpl-r48", object: "chat.completion", model: data.model || "local", choices: [{ index: 0, message, finish_reason: call ? "tool_calls" : "stop" }] }))
  })
})

server.listen(PORT, "127.0.0.1", () => console.log(`model ready on ${PORT}`))
