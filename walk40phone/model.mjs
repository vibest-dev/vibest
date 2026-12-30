// Scripted OpenAI-compatible model for Round 40 Android less-is-more walk.
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const FORM_BRAKE = `<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Two front brake pads fit the winter commuter bike. Which set should we stock before Saturday?"),
  TextField("Your note", $/note, placeholder="e.g. keep 4 pairs on the front rack", variant="longText"),
  Row([
    Button(Text("Organic pads"), action=Event("reply", userMessage=formatString("Stock organic pads. Note: \${/note}"))),
    Button(Text("Sintered pads"), "primary", action=Event("reply", userMessage=formatString("Stock sintered pads. Note: \${/note}")))
  ])
])
</a2ui>`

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
    if (/Prepare Saturday bike workshop/i.test(u)) {
      if (toolCount === 1) {
        return {
          shell:
            'vibest run --harness pi --title "Brake Bench" --issue 1 -- "Check brake pad stock and open one question for Sam." | tee /tmp/shop-brake.json && grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shop-brake.json | head -n1 > /tmp/shop-brake && echo brake_started',
          words: "Start Brake Bench helper",
        }
      }
      if (/brake_started/.test(t)) {
        return {
          say: "Updated `checklist.md` for Saturday and asked Brake Bench to check winter brake pad stock.",
        }
      }
      return { say: "Workshop prep is done." }
    }
    if (/Check brake pad stock/i.test(u)) {
      return { say: "Opened a brake pad question in Attention for Saturday." }
    }
    return { say: "Done." }
  }

  if (/Prepare Saturday bike workshop/i.test(u)) {
    return {
      write: {
        path: "checklist.md",
        content: "# Saturday Bike Workshop\n\n- Check tire pressure pump\n- Stock winter brake pads\n- Open stand at 09:00\n",
      },
      words: "Update checklist.md",
    }
  }
  if (/Check brake pad stock/i.test(u)) {
    return {
      shell: `cat > /tmp/brake-form.a2ui <<'EOF'\n${FORM_BRAKE}\nEOF\nvibest attention open "Which brake pads should we stock for Saturday?" --issue 1 --ui /tmp/brake-form.a2ui`,
      words: "Ask Sam which brake pads to stock",
    }
  }
  return { say: "ok" }
}

const sse = (res, id, model, body) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
  const send = (delta, finish = null) =>
    res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
  if (body.call) {
    send({ role: "assistant", tool_calls: [{ index: 0, id: `call_${id}`, type: "function", function: { name: body.call.name, arguments: "" } }] })
    send({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(body.call.input) } }] })
    send({}, "tool_calls")
  } else {
    send({ role: "assistant", content: body.say ?? "ok" })
    send({}, "stop")
  }
  res.end("data: [DONE]\n\n")
}

let seq = 0
const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url?.includes("/models")) {
    res.writeHead(200, { "content-type": "application/json" })
    return res.end(JSON.stringify({ data: [{ id: "local" }, { id: "local-large" }] }))
  }
  let raw = ""
  req.on("data", (c) => (raw += c))
  req.on("end", () => {
    const id = `r40_${++seq}`
    let body = {}
    try {
      body = JSON.parse(raw || "{}")
    } catch {}
    const step = decide(body.messages ?? [])
    const call = step.shell !== undefined || step.write !== undefined ? callOf(step, body.tools) : undefined
    fs.appendFileSync(
      LOG,
      JSON.stringify({ at: new Date().toISOString(), id, last: textOf((body.messages ?? []).at(-1)).slice(0, 140), out: call ? { call: call.name } : { say: step.say } }) + "\n",
    )
    const out = call ? { call } : { say: step.say ?? "ok" }
    if (body.stream) return sse(res, id, body.model ?? "local", out)
    res.writeHead(200, { "content-type": "application/json" })
    res.end(
      JSON.stringify({
        id,
        object: "chat.completion",
        model: body.model ?? "local",
        choices: [
          call
            ? { index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: `call_${id}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }] }, finish_reason: "tool_calls" }
            : { index: 0, message: { role: "assistant", content: out.say }, finish_reason: "stop" },
        ],
      }),
    )
  })
})

server.listen(PORT, "127.0.0.1", () => fs.appendFileSync(LOG, `model listening on ${PORT}\n`))
